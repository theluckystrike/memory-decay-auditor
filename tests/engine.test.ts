import { describe, expect, it } from 'vitest';
import {
	auditMemoryNotes,
	computeDecayScore,
	daysBetweenIso,
	detectContradictions,
	extractLinkTarget,
	generateBasesDashboard,
	generateCsvReport,
	generateMarkdownReport,
	normalizeConfidence,
	normalizeMemoryType,
	parseIsoDate,
	parseMemoryFrontmatter,
	planArchiveMoves,
	upsertFrontmatterField,
	type MemoryNoteInput,
} from '../src/engine';

const TODAY = '2026-11-27';

describe('frontmatter parsing and normalization', () => {
	it('normalizes memory_type and aliases', () => {
		expect(normalizeMemoryType('fact')).toBe('fact');
		expect(normalizeMemoryType('semantic')).toBe('fact');
		expect(normalizeMemoryType('decision')).toBe('decision');
		expect(normalizeMemoryType('ADR')).toBe('decision');
		expect(normalizeMemoryType('preference')).toBe('preference');
		expect(normalizeMemoryType('procedure')).toBe('procedure');
		expect(normalizeMemoryType('procedural')).toBe('procedure');
		expect(normalizeMemoryType('episodic')).toBe('episodic');
		expect(normalizeMemoryType('unknown')).toBeNull();
	});

	it('normalizes confidence from 0..1, percentages, and low/med/high', () => {
		expect(normalizeConfidence(0.85)).toBe(0.85);
		expect(normalizeConfidence('0.4')).toBe(0.4);
		expect(normalizeConfidence('80%')).toBe(0.8);
		expect(normalizeConfidence('low')).toBe(0.3);
		expect(normalizeConfidence('med')).toBe(0.65);
		expect(normalizeConfidence('medium')).toBe(0.65);
		expect(normalizeConfidence('high')).toBe(0.95);
		expect(normalizeConfidence('not-a-number')).toBeNull();
	});

	it('validates ISO dates strictly', () => {
		expect(parseIsoDate('2026-11-27')).toBe('2026-11-27');
		expect(parseIsoDate('2026-11-27T14:30:00Z')).toBe('2026-11-27');
		expect(parseIsoDate('2026-02-30')).toBeNull();
		expect(parseIsoDate('invalid')).toBeNull();
	});

	it('extracts wikilink and markdown link targets', () => {
		expect(extractLinkTarget('"[[Memory/New Decision|New]]"')).toBe('Memory/New Decision');
		expect(extractLinkTarget('[[Auth ADR#section]]')).toBe('Auth ADR');
		expect(extractLinkTarget('[New](Memory/New.md)')).toBe('Memory/New.md');
		expect(extractLinkTarget('null')).toBeNull();
	});

	it('parses full memory frontmatter with inline comments and tags', () => {
		const md = [
			'---',
			'# Memory metadata',
			'memory_type: decision # ADR',
			'confidence: high',
			'last_verified: 2026-11-10 # reviewed in standup',
			'expires: 2027-01-01',
			'superseded_by: "[[Decisions/Auth v2]]"',
			'subject: Auth Token Policy',
			'tags: [memory, backend]',
			'---',
			'# Body',
		].join('\n');
		const parsed = parseMemoryFrontmatter(md);
		expect(parsed.hasFrontmatter).toBe(true);
		expect(parsed.hasMemoryFields).toBe(true);
		expect(parsed.memoryType).toBe('decision');
		expect(parsed.confidence).toBe(0.95);
		expect(parsed.lastVerified).toBe('2026-11-10');
		expect(parsed.expires).toBe('2027-01-01');
		expect(parsed.supersededBy).toBe('Decisions/Auth v2');
		expect(parsed.subjectKey).toBe('auth-token-policy');
		expect(parsed.tags).toEqual(['memory', 'backend']);
	});
});

describe('atomic YAML last_verified update', () => {
	it('updates existing last_verified while preserving comments, key order, and LF', () => {
		const input = [
			'---',
			'# Keep this comment',
			'memory_type: decision',
			'last_verified: 2026-06-01 # verified by team',
			'confidence: high',
			'---',
			'# Heading',
			'',
			'Body text.',
		].join('\n');

		const out = upsertFrontmatterField(input, 'last_verified', '2026-11-27');
		expect(out).toBe(
			[
				'---',
				'# Keep this comment',
				'memory_type: decision',
				'last_verified: 2026-11-27 # verified by team',
				'confidence: high',
				'---',
				'# Heading',
				'',
				'Body text.',
			].join('\n'),
		);
	});

	it('inserts last_verified into existing CRLF frontmatter preserving CRLF endings', () => {
		const input = [
			'---',
			'memory_type: fact',
			'# inline note',
			'confidence: 0.9',
			'---',
			'# Title',
			'Line 2',
		].join('\r\n');

		const out = upsertFrontmatterField(input, 'last_verified', '2026-11-27');
		expect(out).toContain('\r\n');
		expect(out).not.toMatch(/(?<!\r)\n/);
		expect(out).toBe(
			[
				'---',
				'memory_type: fact',
				'# inline note',
				'confidence: 0.9',
				'last_verified: 2026-11-27',
				'---',
				'# Title',
				'Line 2',
			].join('\r\n'),
		);
	});

	it('creates frontmatter when missing and preserves UTF-8 BOM', () => {
		const input = '\uFEFF# Plain Note\n\nContent.\n';
		const out = upsertFrontmatterField(input, 'last_verified', '2026-11-27');
		expect(out).toBe('\uFEFF---\nlast_verified: 2026-11-27\n---\n# Plain Note\n\nContent.\n');
	});

	it('writes valid YAML with a space when last_verified has an empty value or inline comment', () => {
		const emptyNoSpace = '---\nmemory_type: fact\nlast_verified:\n---\nBody\n';
		expect(upsertFrontmatterField(emptyNoSpace, 'last_verified', '2026-11-27')).toBe(
			'---\nmemory_type: fact\nlast_verified: 2026-11-27\n---\nBody\n',
		);

		const emptyWithComment = '---\nmemory_type: fact\nlast_verified: # todo\n---\nBody\n';
		expect(upsertFrontmatterField(emptyWithComment, 'last_verified', '2026-11-27')).toBe(
			'---\nmemory_type: fact\nlast_verified: 2026-11-27 # todo\n---\nBody\n',
		);
	});

	it('preserves Unicode subject keys and falls back when subject is empty', () => {
		const parsed = parseMemoryFrontmatter(
			'---\nmemory_type: fact\nsubject:\nentity: 認証ポリシー\n---\n',
		);
		expect(parsed.subjectKey).toBe('認証ポリシー');
	});
});

describe('decay scoring and TTL/expires/superseded auditing', () => {
	it('computes calendar days and half-life decay scores accurately', () => {
		expect(daysBetweenIso('2026-11-01', '2026-11-27')).toBe(26);
		expect(
			computeDecayScore({ status: 'expired', ageDays: 1, ttlDays: 180, confidence: 1 }),
		).toBe(0);
		expect(
			computeDecayScore({ status: 'superseded', ageDays: 0, ttlDays: 120, confidence: 0.95 }),
		).toBe(0);
		expect(
			computeDecayScore({ status: 'healthy', ageDays: 60, ttlDays: 60, confidence: 1 }),
		).toBe(50);
		expect(
			computeDecayScore({ status: 'stale', ageDays: 28, ttlDays: 14, confidence: 0.8 }),
		).toBe(20);
	});

	it('classifies expired, superseded, stale, unverified, and healthy notes deterministically', () => {
		const notes: MemoryNoteInput[] = [
			{
				path: 'Memory/Expired.md',
				title: 'Expired',
				content: '---\nmemory_type: fact\nconfidence: high\nlast_verified: 2026-11-26\nexpires: 2026-11-20\n---\n',
			},
			{
				path: 'Memory/ExpiringToday.md',
				title: 'ExpiringToday',
				content: '---\nmemory_type: fact\nconfidence: high\nlast_verified: 2026-11-26\nexpires: 2026-11-27\n---\n',
			},
			{
				path: 'Memory/StaleEpisodic.md',
				title: 'StaleEpisodic',
				content: '---\nmemory_type: episodic\nconfidence: 0.9\nlast_verified: 2026-11-07\n---\n',
			},
			{
				path: 'Memory/HealthyFact.md',
				title: 'HealthyFact',
				content: '---\nmemory_type: fact\nconfidence: 0.9\nlast_verified: 2026-11-07\n---\n',
			},
			{
				path: 'Memory/Unverified.md',
				title: 'Unverified',
				content: '---\nmemory_type: procedure\nconfidence: med\n---\n',
			},
			{
				path: 'Memory/OldADR.md',
				title: 'OldADR',
				content: '---\nmemory_type: decision\nlast_verified: 2026-11-01\nsuperseded_by: "[[Memory/HealthyFact]]"\n---\n',
			},
			{
				path: 'Archive/Memory/AlreadyArchived.md',
				title: 'AlreadyArchived',
				content: '---\nmemory_type: fact\nexpires: 2025-01-01\n---\n',
			},
		];

		const report = auditMemoryNotes(notes, {
			todayIso: TODAY,
			archiveFolder: 'Archive/Memory',
		});

		expect(report.summary.total).toBe(6);
		expect(report.summary.expired).toBe(1);
		expect(report.summary.superseded).toBe(1);
		expect(report.summary.stale).toBe(1);
		expect(report.summary.unverified).toBe(1);
		expect(report.summary.healthy).toBe(2);

		const byPath = new Map(report.records.map((r) => [r.path, r]));
		expect(byPath.get('Memory/Expired.md')?.status).toBe('expired');
		expect(byPath.get('Memory/Expired.md')?.decayScore).toBe(0);
		expect(byPath.get('Memory/ExpiringToday.md')?.status).toBe('healthy');
		expect(byPath.get('Memory/StaleEpisodic.md')?.status).toBe('stale');
		expect(byPath.get('Memory/StaleEpisodic.md')?.decayScore).toBeLessThan(50);
		expect(byPath.get('Memory/HealthyFact.md')?.status).toBe('healthy');
		expect(byPath.get('Memory/Unverified.md')?.status).toBe('unverified');
		expect(byPath.get('Memory/OldADR.md')?.status).toBe('superseded');
		expect(byPath.get('Memory/OldADR.md')?.supersededChain?.terminalPath).toBe('Memory/HealthyFact.md');
	});

	it('resolves multi-hop superseded_by chains and detects cycles without infinite recursion', () => {
		const notes: MemoryNoteInput[] = [
			{
				path: 'Memory/A.md',
				title: 'A',
				content: '---\nmemory_type: decision\nlast_verified: 2026-10-01\nsuperseded_by: "[[B]]"\n---\n',
			},
			{
				path: 'Memory/B.md',
				title: 'B',
				content: '---\nmemory_type: decision\nlast_verified: 2026-10-15\nsuperseded_by: "[[C]]"\n---\n',
			},
			{
				path: 'Memory/C.md',
				title: 'C',
				content: '---\nmemory_type: decision\nlast_verified: 2026-11-20\n---\n',
			},
			{
				path: 'Memory/Cycle1.md',
				title: 'Cycle1',
				content: '---\nmemory_type: decision\nlast_verified: 2026-11-01\nsuperseded_by: "[[Cycle2]]"\n---\n',
			},
			{
				path: 'Memory/Cycle2.md',
				title: 'Cycle2',
				content: '---\nmemory_type: decision\nlast_verified: 2026-11-01\nsuperseded_by: "[[Cycle1]]"\n---\n',
			},
		];

		const report = auditMemoryNotes(notes, { todayIso: TODAY });
		const byPath = new Map(report.records.map((r) => [r.path, r]));

		expect(byPath.get('Memory/A.md')?.supersededChain?.chain).toEqual([
			'Memory/A.md',
			'Memory/B.md',
			'Memory/C.md',
		]);
		expect(byPath.get('Memory/A.md')?.supersededChain?.terminalPath).toBe('Memory/C.md');
		expect(byPath.get('Memory/Cycle1.md')?.supersededChain?.hasCycle).toBe(true);
		expect(report.contradictions.filter((c) => c.kind === 'superseded-cycle')).toHaveLength(1);
	});

	it('ignores includeUntypedInScope when scopeFolder is empty and honors it when scopeFolder is set', () => {
		const notes: MemoryNoteInput[] = [
			{ path: 'Daily/2026-11-27.md', title: '2026-11-27', content: '# Daily\nNo frontmatter.' },
			{ path: 'Memory/Untyped.md', title: 'Untyped', content: '# Untyped\nNo frontmatter.' },
		];
		const noScope = auditMemoryNotes(notes, {
			todayIso: TODAY,
			scopeFolder: '',
			includeUntypedInScope: true,
		});
		expect(noScope.summary.total).toBe(0);

		const withScope = auditMemoryNotes(notes, {
			todayIso: TODAY,
			scopeFolder: 'Memory',
			includeUntypedInScope: true,
		});
		expect(withScope.summary.total).toBe(1);
		expect(withScope.records[0]?.path).toBe('Memory/Untyped.md');
		expect(withScope.records[0]?.status).toBe('unverified');
	});
});

describe('Pro contradiction detector, archive planner, Bases, and reports', () => {
	it('flags conflicting confidence, duplicate active claims, and broken superseded links', () => {
		const notes: MemoryNoteInput[] = [
			{
				path: 'Memory/RateLimitA.md',
				title: 'RateLimitA',
				content: '---\nmemory_type: fact\nsubject: api-rate-limit\nconfidence: high\nlast_verified: 2026-11-20\n---\n',
			},
			{
				path: 'Memory/RateLimitB.md',
				title: 'RateLimitB',
				content: '---\nmemory_type: fact\nsubject: api-rate-limit\nconfidence: low\nlast_verified: 2026-11-18\n---\n',
			},
			{
				path: 'Memory/CacheA.md',
				title: 'CacheA',
				content: '---\nmemory_type: fact\nentity: redis-ttl\nconfidence: 0.9\nlast_verified: 2026-11-20\n---\n',
			},
			{
				path: 'Memory/CacheB.md',
				title: 'CacheB',
				content: '---\nmemory_type: fact\nmemory_key: redis-ttl\nconfidence: 0.85\nlast_verified: 2026-11-21\n---\n',
			},
			{
				path: 'Memory/BrokenSuperseded.md',
				title: 'BrokenSuperseded',
				content: '---\nmemory_type: decision\nlast_verified: 2026-11-01\nsuperseded_by: "[[NonExistent]]"\n---\n',
			},
		];

		const report = auditMemoryNotes(notes, { todayIso: TODAY });
		const kinds = report.contradictions.map((c) => c.kind);
		expect(kinds).toContain('conflicting-confidence');
		expect(kinds).toContain('duplicate-active-claim');
		expect(kinds).toContain('broken-superseded-link');
		expect(detectContradictions(report.records).length).toBe(3);
	});

	it('plans collision-free archive moves for expired and superseded notes', () => {
		const notes: MemoryNoteInput[] = [
			{
				path: 'Memory/Old.md',
				title: 'Old',
				content: '---\nmemory_type: episodic\nexpires: 2026-10-01\n---\n',
			},
			{
				path: 'Memory/Sup.md',
				title: 'Sup',
				content: '---\nmemory_type: decision\nsuperseded_by: "[[Memory/New]]"\n---\n',
			},
			{
				path: 'Memory/New.md',
				title: 'New',
				content: '---\nmemory_type: decision\nlast_verified: 2026-11-26\n---\n',
			},
		];
		const report = auditMemoryNotes(notes, { todayIso: TODAY });
		const existing = new Set(['Archive/Memory/Memory/Old.md']);
		const plan = planArchiveMoves(report.records, 'Archive/Memory', existing);

		expect(plan).toEqual([
			{
				fromPath: 'Memory/Old.md',
				toPath: 'Archive/Memory/Memory/Old-2.md',
				reason: 'expired',
			},
			{
				fromPath: 'Memory/Sup.md',
				toPath: 'Archive/Memory/Memory/Sup.md',
				reason: 'superseded',
			},
		]);
	});

	it('generates valid Bases .base YAML, Markdown report, and RFC-4180 CSV report', () => {
		const baseYaml = generateBasesDashboard({
			scopeFolder: 'Memory',
			archiveFolder: 'Archive/Memory',
			todayIso: TODAY,
		});
		expect(baseYaml).toContain('filters:');
		expect(baseYaml).toContain('!confidence.isEmpty()');
		expect(baseYaml).toContain('date(expires) < today()');
		expect(baseYaml).toContain('file.inFolder("Memory")');
		expect(baseYaml).toContain('!file.inFolder("Archive/Memory")');
		expect(baseYaml).toContain('name: Attention queue');
		expect(baseYaml).toContain('name: Expired and superseded');
		expect(baseYaml).toContain('name: Stale by type');
		expect(baseYaml).toContain('name: Unverified notes');
		expect(baseYaml).toContain('name: All memory notes');

		const notes: MemoryNoteInput[] = [
			{
				path: 'Memory/Auth, v1.md',
				title: 'Auth, v1',
				content: '---\nmemory_type: decision\nconfidence: high\nlast_verified: 2026-11-20\n---\n',
			},
		];
		const report = auditMemoryNotes(notes, { todayIso: TODAY });
		const md = generateMarkdownReport(report);
		expect(md).toContain('# Memory Health Report (2026-11-27)');
		expect(md).toContain('| Memory/Auth, v1.md | decision | healthy |');

		const csv = generateCsvReport(report);
		expect(csv).toContain('path,title,memory_type,status,decay_score');
		expect(csv).toContain('"Memory/Auth, v1.md","Auth, v1",decision,healthy');
	});
});
