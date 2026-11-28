import type { ContradictionFinding, MemoryAuditRecord } from './types';

export interface ContradictionOptions {
	confidenceSpreadThreshold?: number;
}

/**
 * Detects local memory contradictions and duplicate active claims across audited notes:
 * 1. Conflicting confidence among active notes sharing the same subject/entity key.
 * 2. Duplicate active claims sharing the same subject/entity key (none superseded/expired).
 * 3. Broken or cyclic superseded_by chains.
 * 4. Superseded links pointing to a target verified strictly earlier than the superseded note.
 */
export function detectContradictions(
	records: MemoryAuditRecord[],
	options: ContradictionOptions = {},
): ContradictionFinding[] {
	const threshold = options.confidenceSpreadThreshold ?? 0.35;
	const findings: ContradictionFinding[] = [];
	const byPath = new Map<string, MemoryAuditRecord>();
	const bySubject = new Map<string, MemoryAuditRecord[]>();

	for (const rec of records) {
		byPath.set(rec.path, rec);
		if (rec.subjectKey && rec.status !== 'expired' && rec.status !== 'superseded') {
			const group = bySubject.get(rec.subjectKey) ?? [];
			group.push(rec);
			bySubject.set(rec.subjectKey, group);
		}
	}

	// 1 & 2: Subject/entity group contradictions and duplicate active claims
	const sortedSubjects = [...bySubject.keys()].sort((a, b) => a.localeCompare(b));
	for (const subjectKey of sortedSubjects) {
		const group = bySubject.get(subjectKey)!;
		if (group.length < 2) continue;

		const sorted = [...group].sort((a, b) => a.path.localeCompare(b.path));
		const confidences = sorted.map((r) => r.confidence);
		const minConf = Math.min(...confidences);
		const maxConf = Math.max(...confidences);
		const spread = Math.round((maxConf - minConf) * 100) / 100;

		if (spread >= threshold) {
			findings.push({
				kind: 'conflicting-confidence',
				subjectKey,
				paths: sorted.map((r) => r.path),
				severity: 'high',
				message: `Subject "${subjectKey}" has ${sorted.length} active notes with conflicting confidence (${minConf.toFixed(2)} vs ${maxConf.toFixed(2)}).`,
			});
		} else {
			findings.push({
				kind: 'duplicate-active-claim',
				subjectKey,
				paths: sorted.map((r) => r.path),
				severity: 'medium',
				message: `Subject "${subjectKey}" has ${sorted.length} active non-superseded notes (${sorted.map((r) => r.title).join(', ')}).`,
			});
		}
	}

	// 3 & 4: Superseded chain integrity checks
	const seenCycles = new Set<string>();
	for (const rec of records) {
		if (!rec.supersededChain) continue;
		const key = rec.subjectKey ?? rec.path;

		if (rec.supersededChain.hasCycle) {
			const cycleKey = [...new Set(rec.supersededChain.chain)].sort().join('|');
			if (!seenCycles.has(cycleKey)) {
				seenCycles.add(cycleKey);
				findings.push({
					kind: 'superseded-cycle',
					subjectKey: key,
					paths: rec.supersededChain.chain,
					severity: 'high',
					message: `Cyclic superseded_by chain detected: ${rec.supersededChain.chain.join(' -> ')}.`,
				});
			}
		} else if (rec.supersededChain.isBroken) {
			const missing = rec.supersededChain.brokenTarget ?? rec.supersededChain.directTarget;
			findings.push({
				kind: 'broken-superseded-link',
				subjectKey: key,
				paths: [rec.path],
				severity: 'medium',
				message: `${rec.path} points to missing superseded_by target "${missing}".`,
			});
		} else if (rec.supersededChain.resolvedTargetPath && rec.lastVerified) {
			const target = byPath.get(rec.supersededChain.resolvedTargetPath);
			if (target?.lastVerified && target.lastVerified < rec.lastVerified) {
				findings.push({
					kind: 'superseded-older-target',
					subjectKey: key,
					paths: [rec.path, target.path],
					severity: 'medium',
					message: `${rec.path} (verified ${rec.lastVerified}) is superseded by ${target.path} which was verified earlier (${target.lastVerified}).`,
				});
			}
		}
	}

	return findings;
}
