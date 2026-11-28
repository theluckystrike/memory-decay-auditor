import {
	auditMemoryNotes,
	generateBasesDashboard,
	generateCsvReport,
	planArchiveMoves,
	type MemoryNoteInput,
} from './engine';
import { PLUGIN_ID, PRO_UI } from './pro';
import { demoText, type WhatProConfig, type WhatProDemoFeature } from './pro-ui';

const SAMPLE_TODAY = '2026-11-27';

const SAMPLE_NOTES: MemoryNoteInput[] = [
	{
		path: 'Memory/Decisions/Auth Token Signing.md',
		title: 'Auth Token Signing',
		content: [
			'---',
			'memory_type: decision',
			'subject: auth-signing',
			'confidence: high',
			'last_verified: 2026-11-20',
			'---',
			'# Auth Token Signing',
			'',
			'Use RS256 with 14-day key rotation.',
		].join('\n'),
	},
	{
		path: 'Memory/Decisions/Legacy HS256 Auth.md',
		title: 'Legacy HS256 Auth',
		content: [
			'---',
			'memory_type: decision',
			'subject: auth-signing',
			'confidence: low',
			'last_verified: 2026-08-01',
			'superseded_by: "[[Memory/Decisions/Auth Token Signing]]"',
			'---',
			'# Legacy HS256 Auth',
			'',
			'Old symmetric token policy.',
		].join('\n'),
	},
	{
		path: 'Memory/Facts/API Rate Limit v1.md',
		title: 'API Rate Limit v1',
		content: [
			'---',
			'memory_type: fact',
			'subject: api-rate-limit',
			'confidence: 0.9',
			'last_verified: 2026-11-15',
			'---',
			'# API Rate Limit v1',
			'',
			'Edge gateway enforces 120 req/min.',
		].join('\n'),
	},
	{
		path: 'Memory/Facts/API Rate Limit Draft.md',
		title: 'API Rate Limit Draft',
		content: [
			'---',
			'memory_type: fact',
			'subject: api-rate-limit',
			'confidence: low',
			'last_verified: 2026-10-10',
			'---',
			'# API Rate Limit Draft',
			'',
			'Draft note citing 60 req/min.',
		].join('\n'),
	},
	{
		path: 'Memory/Episodic/Q3 Migration Checklist.md',
		title: 'Q3 Migration Checklist',
		content: [
			'---',
			'memory_type: episodic',
			'confidence: med',
			'last_verified: 2026-09-01',
			'expires: 2026-10-15',
			'---',
			'# Q3 Migration Checklist',
			'',
			'Temporary cutover steps.',
		].join('\n'),
	},
];

export const WHAT_PRO_FEATURES: WhatProDemoFeature[] = [
	{
		id: 'batch-archive-undo',
		line: 'Batch archive expired and superseded notes into a configurable folder with a one-click undo log.',
		demo: (el) => {
			const report = auditMemoryNotes(SAMPLE_NOTES, { todayIso: SAMPLE_TODAY });
			const moves = planArchiveMoves(report.records, 'Archive/Memory');
			const lines = moves.map((m) => `[${m.reason}] ${m.fromPath} -> ${m.toPath}`);
			demoText(
				el,
				`Planned ${moves.length} collision-free archive moves (restorable in one command):`,
				lines.join('\n'),
			);
		},
	},
	{
		id: 'local-contradictions',
		line: 'Local contradiction and duplicate-claim detector for shared subjects, conflicting confidence, and broken chains.',
		demo: (el) => {
			const report = auditMemoryNotes(SAMPLE_NOTES, { todayIso: SAMPLE_TODAY });
			const lines = report.contradictions.map(
				(c) => `[${c.severity}] (${c.kind}) ${c.message}`,
			);
			demoText(
				el,
				`Detected ${report.contradictions.length} local contradiction finding(s) with zero cloud calls:`,
				lines.join('\n'),
			);
		},
	},
	{
		id: 'bases-health-dashboard',
		line: 'Generate an Obsidian Bases (.base) memory health dashboard with Attention Queue and Unverified views.',
		demo: (el) => {
			const yaml = generateBasesDashboard({
				scopeFolder: 'Memory',
				archiveFolder: 'Archive/Memory',
				todayIso: SAMPLE_TODAY,
			});
			demoText(el, 'Generated Memory Health.base preview:', yaml.trim());
		},
	},
	{
		id: 'decay-score-reports',
		line: 'Export decay-score CSV and Markdown health reports across your entire memory vault.',
		demo: (el) => {
			const report = auditMemoryNotes(SAMPLE_NOTES, { todayIso: SAMPLE_TODAY });
			const csv = generateCsvReport(report);
			demoText(
				el,
				`Generated CSV report for ${report.summary.total} notes (average health score ${report.summary.averageScore}/100):`,
				csv.trim(),
			);
		},
	},
];

export const WHAT_PRO_CONFIG: WhatProConfig = {
	pluginId: PLUGIN_ID,
	pluginName: 'Memory Decay Auditor',
	features: WHAT_PRO_FEATURES,
	priceText: PRO_UI.priceText,
};
