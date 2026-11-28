import {
	DEFAULT_TTL_DAYS,
	type AuditOptions,
	type AuditSummary,
	type DecayStatus,
	type DecayTtlMap,
	type MemoryAuditRecord,
	type MemoryNoteInput,
	type MemoryType,
	type SupersededChainInfo,
	type VaultAuditReport,
} from './types';
import {
	normalizeVaultPath,
	parseIsoDate,
	parseMemoryFrontmatter,
} from './frontmatter';
import { detectContradictions } from './contradictions';

const MS_PER_DAY = 86_400_000;

/** Computes whole calendar days between two YYYY-MM-DD strings (toIso - fromIso). */
export function daysBetweenIso(fromIso: string, toIso: string): number {
	const a = isoToUtcMs(fromIso);
	const b = isoToUtcMs(toIso);
	return Math.round((b - a) / MS_PER_DAY);
}

function isoToUtcMs(iso: string): number {
	const parts = iso.split('-');
	return Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
}

/** Merges partial TTL overrides with defaults, clamping to sensible positive integers. */
export function resolveTtlMap(overrides?: Partial<DecayTtlMap>): DecayTtlMap {
	const clamp = (val: number | undefined, fallback: number): number => {
		if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
		return Math.max(1, Math.min(3650, Math.round(val)));
	};
	return {
		episodic: clamp(overrides?.episodic, DEFAULT_TTL_DAYS.episodic),
		procedure: clamp(overrides?.procedure, DEFAULT_TTL_DAYS.procedure),
		preference: clamp(overrides?.preference, DEFAULT_TTL_DAYS.preference),
		decision: clamp(overrides?.decision, DEFAULT_TTL_DAYS.decision),
		fact: clamp(overrides?.fact, DEFAULT_TTL_DAYS.fact),
	};
}

/**
 * Computes a deterministic 0..100 decay health score using exponential half-life decay.
 * - Expired or superseded notes score 0.
 * - Unverified notes score Math.round(35 * confidence).
 * - Verified notes decay with half-life = ttlDays, modulated by confidence:
 *   score = round(100 * confidence * 0.5^(max(0, ageDays) / ttlDays))
 */
export function computeDecayScore(params: {
	status: DecayStatus;
	ageDays: number | null;
	ttlDays: number;
	confidence: number;
}): number {
	const { status, ageDays, ttlDays, confidence } = params;
	const conf = Math.max(0, Math.min(1, confidence));
	if (status === 'expired' || status === 'superseded') return 0;
	if (status === 'unverified' || ageDays === null) {
		return Math.max(0, Math.min(100, Math.round(35 * conf)));
	}
	const clampedAge = Math.max(0, ageDays);
	const safeTtl = Math.max(1, ttlDays);
	const factor = Math.pow(0.5, clampedAge / safeTtl);
	return Math.max(0, Math.min(100, Math.round(100 * conf * factor)));
}

function buildPathLookup(notes: MemoryNoteInput[]): Map<string, string> {
	const map = new Map<string, string>();
	for (const note of notes) {
		const normPath = normalizeVaultPath(note.path);
		const withoutExt = normPath.replace(/\.md$/i, '');
		const basename = withoutExt.split('/').pop() ?? withoutExt;
		map.set(normPath.toLowerCase(), normPath);
		map.set(withoutExt.toLowerCase(), normPath);
		if (!map.has(basename.toLowerCase())) {
			map.set(basename.toLowerCase(), normPath);
		}
		if (note.title && !map.has(note.title.trim().toLowerCase())) {
			map.set(note.title.trim().toLowerCase(), normPath);
		}
	}
	return map;
}

function resolveTarget(target: string, lookup: Map<string, string>): string | null {
	const norm = normalizeVaultPath(target).toLowerCase();
	const withoutExt = norm.replace(/\.md$/i, '');
	return lookup.get(norm) ?? lookup.get(withoutExt) ?? null;
}

/** Resolves a superseded_by chain from a starting note path, detecting cycles and broken links. */
export function resolveSupersededChain(
	startPath: string,
	supersededMap: Map<string, string>,
	pathLookup: Map<string, string>,
): SupersededChainInfo | null {
	const directTarget = supersededMap.get(startPath);
	if (!directTarget) return null;

	const chain: string[] = [startPath];
	const visited = new Set<string>([startPath]);
	let currentTarget: string | undefined = directTarget;
	let resolvedFirst: string | null = null;
	let hasCycle = false;
	let isBroken = false;
	let brokenTarget: string | null = null;
	let terminalPath: string | null = null;

	while (currentTarget) {
		const resolved = resolveTarget(currentTarget, pathLookup);
		if (resolvedFirst === null) {
			resolvedFirst = resolved;
		}
		if (!resolved) {
			isBroken = true;
			brokenTarget = currentTarget;
			break;
		}
		if (visited.has(resolved)) {
			hasCycle = true;
			chain.push(resolved);
			break;
		}
		visited.add(resolved);
		chain.push(resolved);
		terminalPath = resolved;
		currentTarget = supersededMap.get(resolved);
	}

	return {
		directTarget,
		resolvedTargetPath: resolvedFirst,
		chain,
		terminalPath: hasCycle ? null : terminalPath,
		hasCycle,
		isBroken,
		brokenTarget,
	};
}

const STATUS_PRIORITY: Record<DecayStatus, number> = {
	expired: 0,
	superseded: 1,
	stale: 2,
	unverified: 3,
	healthy: 4,
};

/** Audits a collection of vault notes and returns decay records, contradictions, and summary. */
export function auditMemoryNotes(
	notes: MemoryNoteInput[],
	options: AuditOptions,
): VaultAuditReport {
	const todayIso = parseIsoDate(options.todayIso) ?? options.todayIso;
	const ttlMap = resolveTtlMap(options.ttlDays);
	const scopeFolder = normalizeVaultPath(options.scopeFolder ?? '');
	const archiveFolder = normalizeVaultPath(options.archiveFolder ?? '');
	const includeUntyped = options.includeUntypedInScope ?? false;

	const pathLookup = buildPathLookup(notes);
	const parsedByPath = new Map<string, ReturnType<typeof parseMemoryFrontmatter>>();
	const supersededMap = new Map<string, string>();

	for (const note of notes) {
		const normPath = normalizeVaultPath(note.path);
		const parsed = parseMemoryFrontmatter(note.content);
		parsedByPath.set(normPath, parsed);
		if (parsed.supersededBy) {
			supersededMap.set(normPath, parsed.supersededBy);
		}
	}

	const records: MemoryAuditRecord[] = [];

	for (const note of notes) {
		const normPath = normalizeVaultPath(note.path);

		// Skip notes already inside the archive folder
		if (archiveFolder !== '' && (normPath === archiveFolder || normPath.startsWith(`${archiveFolder}/`))) {
			continue;
		}

		// Apply optional scope folder filter
		if (scopeFolder !== '' && !normPath.startsWith(`${scopeFolder}/`) && normPath !== scopeFolder) {
			continue;
		}

		const parsed = parsedByPath.get(normPath)!;
		if (!parsed.hasMemoryFields && !(includeUntyped && scopeFolder !== '')) {
			continue;
		}

		const isDefaultType = parsed.memoryType === null;
		const memoryType: MemoryType = parsed.memoryType ?? 'fact';
		const ttlDays = ttlMap[memoryType];
		const confidence = parsed.confidence ?? 0.8;
		const ageDays = parsed.lastVerified ? daysBetweenIso(parsed.lastVerified, todayIso) : null;
		const daysUntilExpiry = parsed.expires ? daysBetweenIso(todayIso, parsed.expires) : null;
		const supersededChain = resolveSupersededChain(normPath, supersededMap, pathLookup);

		const reasons: string[] = [];
		let status: DecayStatus;

		if (daysUntilExpiry !== null && daysUntilExpiry < 0) {
			status = 'expired';
			reasons.push(`Expired ${Math.abs(daysUntilExpiry)}d ago (${parsed.expires}).`);
		} else if (parsed.supersededBy) {
			status = 'superseded';
			if (supersededChain?.hasCycle) {
				reasons.push(`Superseded by ${parsed.supersededBy} (cyclic chain detected).`);
			} else if (supersededChain?.isBroken) {
				reasons.push(`Superseded by ${parsed.supersededBy} (target note not found).`);
			} else if (supersededChain && supersededChain.chain.length > 2 && supersededChain.terminalPath) {
				reasons.push(
					`Superseded via ${supersededChain.chain.length - 1}-hop chain ending at ${supersededChain.terminalPath}.`,
				);
			} else {
				reasons.push(`Superseded by ${parsed.supersededBy}.`);
			}
		} else if (ageDays === null) {
			status = 'unverified';
			reasons.push(
				parsed.rawLastVerified
					? `Invalid last_verified date (${parsed.rawLastVerified}).`
					: 'Missing last_verified date.',
			);
		} else if (ageDays > ttlDays) {
			status = 'stale';
			reasons.push(`Verified ${ageDays}d ago (TTL for ${memoryType} is ${ttlDays}d).`);
		} else {
			status = 'healthy';
			if (daysUntilExpiry !== null && daysUntilExpiry <= 7) {
				reasons.push(`Expires in ${daysUntilExpiry}d (${parsed.expires}).`);
			} else {
				reasons.push(`Verified ${Math.max(0, ageDays)}d ago (within ${ttlDays}d TTL).`);
			}
		}

		const decayScore = computeDecayScore({
			status,
			ageDays,
			ttlDays,
			confidence,
		});

		records.push({
			path: normPath,
			title: note.title,
			memoryType,
			isDefaultType,
			confidence,
			rawConfidence: parsed.rawConfidence,
			lastVerified: parsed.lastVerified,
			expires: parsed.expires,
			supersededBy: parsed.supersededBy,
			supersededChain,
			subjectKey: parsed.subjectKey,
			status,
			decayScore,
			ageDays,
			ttlDays,
			daysUntilExpiry,
			reasons,
			mtime: note.mtime,
		});
	}

	records.sort((a, b) => {
		const pDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
		if (pDiff !== 0) return pDiff;
		if (a.decayScore !== b.decayScore) return a.decayScore - b.decayScore;
		return a.path.localeCompare(b.path);
	});

	const contradictions = detectContradictions(records, {
		confidenceSpreadThreshold: options.confidenceSpreadThreshold ?? 0.35,
	});

	const summary = computeSummary(records, contradictions.length);

	return {
		todayIso,
		records,
		contradictions,
		summary,
	};
}

function computeSummary(records: MemoryAuditRecord[], contradictionCount: number): AuditSummary {
	let expired = 0;
	let superseded = 0;
	let stale = 0;
	let unverified = 0;
	let healthy = 0;
	let scoreSum = 0;

	for (const r of records) {
		scoreSum += r.decayScore;
		if (r.status === 'expired') expired++;
		else if (r.status === 'superseded') superseded++;
		else if (r.status === 'stale') stale++;
		else if (r.status === 'unverified') unverified++;
		else healthy++;
	}

	const total = records.length;
	return {
		total,
		expired,
		superseded,
		stale,
		unverified,
		healthy,
		attentionCount: expired + superseded + stale + unverified,
		averageScore: total > 0 ? Math.round(scoreSum / total) : 100,
		contradictionCount,
	};
}
