export type MemoryType = 'fact' | 'decision' | 'preference' | 'procedure' | 'episodic';

export const MEMORY_TYPES: readonly MemoryType[] = [
	'fact',
	'decision',
	'preference',
	'procedure',
	'episodic',
] as const;

export type DecayStatus = 'expired' | 'superseded' | 'stale' | 'unverified' | 'healthy';

export type DecayTtlMap = Record<MemoryType, number>;

export const DEFAULT_TTL_DAYS: DecayTtlMap = {
	episodic: 14,
	procedure: 60,
	preference: 90,
	decision: 120,
	fact: 180,
};

export interface ParsedMemoryFrontmatter {
	hasFrontmatter: boolean;
	hasMemoryFields: boolean;
	memoryType: MemoryType | null;
	rawMemoryType: string | null;
	confidence: number | null;
	rawConfidence: string | null;
	lastVerified: string | null;
	rawLastVerified: string | null;
	expires: string | null;
	rawExpires: string | null;
	supersededBy: string | null;
	rawSupersededBy: string | null;
	subjectKey: string | null;
	tags: string[];
}

export interface MemoryNoteInput {
	path: string;
	title: string;
	content: string;
	mtime?: number;
}

export interface SupersededChainInfo {
	directTarget: string;
	resolvedTargetPath: string | null;
	chain: string[];
	terminalPath: string | null;
	hasCycle: boolean;
	isBroken: boolean;
	brokenTarget?: string | null;
}

export interface MemoryAuditRecord {
	path: string;
	title: string;
	memoryType: MemoryType;
	isDefaultType: boolean;
	confidence: number;
	rawConfidence: string | null;
	lastVerified: string | null;
	expires: string | null;
	supersededBy: string | null;
	supersededChain: SupersededChainInfo | null;
	subjectKey: string | null;
	status: DecayStatus;
	decayScore: number;
	ageDays: number | null;
	ttlDays: number;
	daysUntilExpiry: number | null;
	reasons: string[];
	mtime?: number;
}

export type ContradictionKind =
	| 'conflicting-confidence'
	| 'duplicate-active-claim'
	| 'broken-superseded-link'
	| 'superseded-cycle'
	| 'superseded-older-target';

export interface ContradictionFinding {
	kind: ContradictionKind;
	subjectKey: string;
	paths: string[];
	message: string;
	severity: 'high' | 'medium';
}

export interface AuditOptions {
	todayIso: string;
	ttlDays?: Partial<DecayTtlMap>;
	includeUntypedInScope?: boolean;
	scopeFolder?: string;
	archiveFolder?: string;
	confidenceSpreadThreshold?: number;
}

export interface AuditSummary {
	total: number;
	expired: number;
	superseded: number;
	stale: number;
	unverified: number;
	healthy: number;
	attentionCount: number;
	averageScore: number;
	contradictionCount: number;
}

export interface VaultAuditReport {
	todayIso: string;
	records: MemoryAuditRecord[];
	contradictions: ContradictionFinding[];
	summary: AuditSummary;
}

export interface ArchiveMoveItem {
	fromPath: string;
	toPath: string;
	reason: 'expired' | 'superseded';
}

export interface ArchiveUndoBatch {
	id: string;
	createdAtIso: string;
	archiveFolder: string;
	moves: ArchiveMoveItem[];
}
