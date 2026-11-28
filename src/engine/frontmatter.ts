import type { MemoryType, ParsedMemoryFrontmatter } from './types';

const MEMORY_TYPE_ALIASES: Record<string, MemoryType> = {
	fact: 'fact',
	semantic: 'fact',
	knowledge: 'fact',
	decision: 'decision',
	adr: 'decision',
	preference: 'preference',
	pref: 'preference',
	procedure: 'procedure',
	procedural: 'procedure',
	runbook: 'procedure',
	sop: 'procedure',
	episodic: 'episodic',
	episode: 'episodic',
	session: 'episodic',
};

/** Normalizes a vault path by removing leading/trailing slashes and backslashes. */
export function normalizeVaultPath(raw: string): string {
	return raw
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+/, '')
		.replace(/\/+$/, '');
}

/** Strips outer single/double quotes and inline YAML comments from a scalar value. */
export function cleanYamlScalar(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed === '') return '';

	if (trimmed.startsWith('"')) {
		const end = findClosingQuote(trimmed, '"');
		if (end > 0) return trimmed.slice(1, end).replace(/\\"/g, '"').trim();
	}
	if (trimmed.startsWith("'")) {
		const end = findClosingQuote(trimmed, "'");
		if (end > 0) return trimmed.slice(1, end).replace(/''/g, "'").trim();
	}

	// Remove trailing inline comment preceded by whitespace
	const hashIdx = trimmed.search(/\s+#/);
	const noComment = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
	return noComment.trim();
}

function findClosingQuote(str: string, quote: '"' | "'"): number {
	for (let i = 1; i < str.length; i++) {
		if (quote === '"' && str[i] === '\\') {
			i++;
			continue;
		}
		if (quote === "'" && str[i] === "'" && str[i + 1] === "'") {
			i++;
			continue;
		}
		if (str[i] === quote) return i;
	}
	return -1;
}

/** Parses an ISO date (YYYY-MM-DD or YYYY-MM-DDTHH:mm...) and validates calendar bounds. */
export function parseIsoDate(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const clean = cleanYamlScalar(raw);
	const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/.exec(clean);
	if (!m) return null;
	const year = Number(m[1]);
	const month = Number(m[2]);
	const day = Number(m[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	const probe = new Date(Date.UTC(year, month - 1, day));
	if (
		probe.getUTCFullYear() !== year ||
		probe.getUTCMonth() !== month - 1 ||
		probe.getUTCDate() !== day
	) {
		return null;
	}
	return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Formats a Date as local/UTC YYYY-MM-DD (UTC when utc=true). */
export function formatIsoDate(date: Date, utc = false): string {
	const y = utc ? date.getUTCFullYear() : date.getFullYear();
	const m = (utc ? date.getUTCMonth() : date.getMonth()) + 1;
	const d = utc ? date.getUTCDate() : date.getDate();
	return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Normalizes memory_type strings (including common aliases like semantic/procedural). */
export function normalizeMemoryType(raw: string | null | undefined): MemoryType | null {
	if (!raw) return null;
	const key = cleanYamlScalar(raw).toLowerCase();
	return MEMORY_TYPE_ALIASES[key] ?? null;
}

/** Normalizes confidence from 0..1 numbers, 0..100 percentages, or low/med/medium/high. */
export function normalizeConfidence(raw: string | number | null | undefined): number | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === 'number') {
		if (!Number.isFinite(raw)) return null;
		if (raw > 1 && raw <= 100) return round2(raw / 100);
		return round2(Math.max(0, Math.min(1, raw)));
	}
	const clean = cleanYamlScalar(raw).toLowerCase();
	if (clean === '') return null;
	if (clean === 'low') return 0.3;
	if (clean === 'med' || clean === 'medium') return 0.65;
	if (clean === 'high') return 0.95;

	const pctMatch = /^(\d+(?:\.\d+)?)%$/.exec(clean);
	if (pctMatch) {
		const n = Number(pctMatch[1]);
		if (!Number.isFinite(n)) return null;
		return round2(Math.max(0, Math.min(1, n / 100)));
	}

	const num = Number(clean);
	if (!Number.isFinite(num)) return null;
	if (num > 1 && num <= 100) return round2(num / 100);
	return round2(Math.max(0, Math.min(1, num)));
}

/** Extracts the target path or note title from a wikilink or plain string. */
export function extractLinkTarget(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const clean = cleanYamlScalar(raw);
	if (clean === '' || clean.toLowerCase() === 'null' || clean === '~') return null;

	const wiki = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/.exec(clean);
	if (wiki && wiki[1]) {
		return normalizeVaultPath(wiki[1]);
	}
	const mdLink = /^\[[^\]]*\]\(([^)]+)\)$/.exec(clean);
	if (mdLink && mdLink[1]) {
		return normalizeVaultPath(mdLink[1]);
	}
	return normalizeVaultPath(clean);
}

/** Normalizes a subject/entity/memory_key string for deterministic matching (Unicode-safe). */
export function normalizeSubjectKey(raw: string | null | undefined): string | null {
	if (!raw) return null;
	const clean = cleanYamlScalar(raw)
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '');
	return clean === '' ? null : clean;
}

function round2(n: number): number {
	return Math.round(n * 100) / 100;
}

interface FrontmatterSpan {
	eol: '\r\n' | '\n';
	startLineIdx: number;
	endLineIdx: number;
	lines: string[];
}

function detectEol(content: string): '\r\n' | '\n' {
	return content.includes('\r\n') ? '\r\n' : '\n';
}

function findFrontmatterSpan(content: string): FrontmatterSpan | null {
	const eol = detectEol(content);
	const lines = content.split(/\r?\n/);
	if (lines.length < 2) return null;
	// Strip optional UTF-8 BOM from line 0 check
	const first = (lines[0] ?? '').replace(/^\uFEFF/, '');
	if (first.trim() !== '---') return null;

	for (let i = 1; i < lines.length; i++) {
		const trimmed = (lines[i] ?? '').trim();
		if (trimmed === '---' || trimmed === '...') {
			return { eol, startLineIdx: 0, endLineIdx: i, lines };
		}
	}
	return null;
}

/** Parses memory-related frontmatter fields from Markdown content without external YAML deps. */
export function parseMemoryFrontmatter(content: string): ParsedMemoryFrontmatter {
	const empty: ParsedMemoryFrontmatter = {
		hasFrontmatter: false,
		hasMemoryFields: false,
		memoryType: null,
		rawMemoryType: null,
		confidence: null,
		rawConfidence: null,
		lastVerified: null,
		rawLastVerified: null,
		expires: null,
		rawExpires: null,
		supersededBy: null,
		rawSupersededBy: null,
		subjectKey: null,
		tags: [],
	};

	const span = findFrontmatterSpan(content);
	if (!span) return empty;

	const fields = new Map<string, string>();
	const tags: string[] = [];
	let inTagsList = false;

	for (let i = span.startLineIdx + 1; i < span.endLineIdx; i++) {
		const line = span.lines[i] ?? '';
		const trimmed = line.trim();
		if (trimmed === '' || trimmed.startsWith('#')) continue;

		if (inTagsList) {
			const listMatch = /^\s*-\s+(.+)$/.exec(line);
			if (listMatch && listMatch[1]) {
				const tag = cleanYamlScalar(listMatch[1]).replace(/^#/, '');
				if (tag) tags.push(tag);
				continue;
			}
			inTagsList = false;
		}

		const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
		if (!kv || !kv[1]) continue;

		const key = kv[1].toLowerCase();
		const val = kv[2] ?? '';

		if (key === 'tags' || key === 'tag') {
			const cleaned = val.trim();
			if (cleaned === '') {
				inTagsList = true;
			} else if (cleaned.startsWith('[') && cleaned.endsWith(']')) {
				const inner = cleaned.slice(1, -1);
				for (const part of inner.split(',')) {
					const t = cleanYamlScalar(part).replace(/^#/, '');
					if (t) tags.push(t);
				}
			} else {
				const t = cleanYamlScalar(cleaned).replace(/^#/, '');
				if (t) tags.push(t);
			}
			continue;
		}

		if (!fields.has(key)) {
			fields.set(key, val);
		}
	}

	const rawMemoryType = fields.get('memory_type') ?? null;
	const rawConfidence = fields.get('confidence') ?? null;
	const rawLastVerified = fields.get('last_verified') ?? null;
	const rawExpires = fields.get('expires') ?? null;
	const rawSupersededBy = fields.get('superseded_by') ?? null;
	const rawSubject =
		[fields.get('subject'), fields.get('entity'), fields.get('memory_key')].find(
			(v) => v !== undefined && cleanYamlScalar(v) !== '',
		) ?? null;

	const hasMemoryFields =
		rawMemoryType !== null ||
		rawConfidence !== null ||
		rawLastVerified !== null ||
		rawExpires !== null ||
		rawSupersededBy !== null;

	return {
		hasFrontmatter: true,
		hasMemoryFields,
		memoryType: normalizeMemoryType(rawMemoryType),
		rawMemoryType: rawMemoryType !== null ? cleanYamlScalar(rawMemoryType) : null,
		confidence: normalizeConfidence(rawConfidence),
		rawConfidence: rawConfidence !== null ? cleanYamlScalar(rawConfidence) : null,
		lastVerified: parseIsoDate(rawLastVerified),
		rawLastVerified: rawLastVerified !== null ? cleanYamlScalar(rawLastVerified) : null,
		expires: parseIsoDate(rawExpires),
		rawExpires: rawExpires !== null ? cleanYamlScalar(rawExpires) : null,
		supersededBy: extractLinkTarget(rawSupersededBy),
		rawSupersededBy: rawSupersededBy !== null ? cleanYamlScalar(rawSupersededBy) : null,
		subjectKey: normalizeSubjectKey(rawSubject),
		tags,
	};
}

/**
 * Atomically updates or inserts a scalar YAML frontmatter key while preserving
 * existing comments, key order, inline comments on the updated line, and CRLF/LF line endings.
 */
export function upsertFrontmatterField(
	content: string,
	key: string,
	value: string,
): string {
	const eol = detectEol(content);
	const span = findFrontmatterSpan(content);

	if (!span) {
		const hasBom = content.startsWith('\uFEFF');
		const body = hasBom ? content.slice(1) : content;
		const prefix = hasBom ? '\uFEFF' : '';
		const fm = `---${eol}${key}: ${value}${eol}---${eol}`;
		if (body === '') return `${prefix}${fm}`;
		return `${prefix}${fm}${body}`;
	}

	const lines = [...span.lines];
	const keyRegex = new RegExp(`^(${escapeRegex(key)})(\\s*:\\s*)(.*)$`, 'i');
	let updated = false;

	for (let i = span.startLineIdx + 1; i < span.endLineIdx; i++) {
		const line = lines[i] ?? '';
		const match = keyRegex.exec(line);
		if (match) {
			const keyPart = match[1] ?? key;
			const rawSep = match[2] ?? ': ';
			const sep = /\s$/.test(rawSep) ? rawSep : `${rawSep} `;
			const existingVal = match[3] ?? '';
			let trailingComment = '';
			if (existingVal.startsWith('#')) {
				trailingComment = ` ${existingVal}`;
			} else {
				const commentMatch = /(\s+#.*)$/.exec(existingVal);
				trailingComment = commentMatch ? commentMatch[1] ?? '' : '';
			}
			lines[i] = `${keyPart}${sep}${value}${trailingComment}`;
			updated = true;
			break;
		}
	}

	if (!updated) {
		lines.splice(span.endLineIdx, 0, `${key}: ${value}`);
	}

	return lines.join(eol);
}

function escapeRegex(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
