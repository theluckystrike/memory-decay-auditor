import { PluginSettingTab, type App, type SettingDefinitionItem, type SettingGroupItem } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { sponsorsSettingItems } from './license/github-obsidian';
import { DEFAULT_TTL_DAYS, type ArchiveUndoBatch, type DecayTtlMap } from './engine';
import { PLUGIN_ID, PRO_UI } from './pro';
import { proValueCardSettingItem } from './pro-ui';
import type MemoryDecayAuditorPlugin from './main';

export interface MemoryDecayAuditorSettings {
	scopeFolder: string;
	includeUntypedInScope: boolean;
	ttlDays: DecayTtlMap;
	archiveFolder: string;
	confidenceSpreadThreshold: number;
	basesDashboardPath: string;
	markdownReportPath: string;
	csvReportPath: string;
	lastUndoBatch: ArchiveUndoBatch | null;
}

export const DEFAULT_SETTINGS: MemoryDecayAuditorSettings = {
	scopeFolder: '',
	includeUntypedInScope: false,
	ttlDays: { ...DEFAULT_TTL_DAYS },
	archiveFolder: 'Archive/Memory',
	confidenceSpreadThreshold: 0.35,
	basesDashboardPath: 'Memory Health.base',
	markdownReportPath: 'Memory Health Report.md',
	csvReportPath: 'memory-health-report.csv',
	lastUndoBatch: null,
};

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
	if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
	return Math.max(min, Math.min(max, Math.round(v)));
}

function clampFloat(v: unknown, fallback: number, min: number, max: number): number {
	if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
	return Math.round(Math.max(min, Math.min(max, v)) * 100) / 100;
}

function nonEmptyString(v: unknown, fallback: string): string {
	return typeof v === 'string' && v.trim() !== '' ? v.trim() : fallback;
}

function normalizeUndoBatch(v: unknown): ArchiveUndoBatch | null {
	if (!v || typeof v !== 'object') return null;
	const raw = v as Partial<ArchiveUndoBatch>;
	if (typeof raw.id !== 'string' || typeof raw.createdAtIso !== 'string' || !Array.isArray(raw.moves)) {
		return null;
	}
	const moves = raw.moves.filter(
		(m): m is ArchiveUndoBatch['moves'][number] =>
			Boolean(m) &&
			typeof m.fromPath === 'string' &&
			typeof m.toPath === 'string' &&
			(m.reason === 'expired' || m.reason === 'superseded'),
	);
	if (moves.length === 0) return null;
	return {
		id: raw.id,
		createdAtIso: raw.createdAtIso,
		archiveFolder: typeof raw.archiveFolder === 'string' ? raw.archiveFolder : DEFAULT_SETTINGS.archiveFolder,
		moves,
	};
}

/** Fills gaps and drops invalid values from saved data so hand-edited data.json never breaks the plugin. */
export function normalizeSettings(
	saved: Partial<MemoryDecayAuditorSettings> | null | undefined,
): MemoryDecayAuditorSettings {
	const s = saved ?? {};
	const rawTtl = (s.ttlDays ?? {}) as Partial<DecayTtlMap>;
	return {
		scopeFolder: typeof s.scopeFolder === 'string' ? s.scopeFolder.trim() : '',
		includeUntypedInScope:
			typeof s.includeUntypedInScope === 'boolean'
				? s.includeUntypedInScope
				: DEFAULT_SETTINGS.includeUntypedInScope,
		ttlDays: {
			episodic: clampInt(rawTtl.episodic, DEFAULT_TTL_DAYS.episodic, 1, 3650),
			procedure: clampInt(rawTtl.procedure, DEFAULT_TTL_DAYS.procedure, 1, 3650),
			preference: clampInt(rawTtl.preference, DEFAULT_TTL_DAYS.preference, 1, 3650),
			decision: clampInt(rawTtl.decision, DEFAULT_TTL_DAYS.decision, 1, 3650),
			fact: clampInt(rawTtl.fact, DEFAULT_TTL_DAYS.fact, 1, 3650),
		},
		archiveFolder: nonEmptyString(s.archiveFolder, DEFAULT_SETTINGS.archiveFolder),
		confidenceSpreadThreshold: clampFloat(
			s.confidenceSpreadThreshold,
			DEFAULT_SETTINGS.confidenceSpreadThreshold,
			0.1,
			0.9,
		),
		basesDashboardPath: nonEmptyString(s.basesDashboardPath, DEFAULT_SETTINGS.basesDashboardPath),
		markdownReportPath: nonEmptyString(s.markdownReportPath, DEFAULT_SETTINGS.markdownReportPath),
		csvReportPath: nonEmptyString(s.csvReportPath, DEFAULT_SETTINGS.csvReportPath),
		lastUndoBatch: normalizeUndoBatch(s.lastUndoBatch),
	};
}

export class MemoryDecayAuditorSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: MemoryDecayAuditorPlugin,
		private readonly pro: SponsorsManager,
		private readonly openWhatPro: () => void,
	) {
		super(app, plugin);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: 'group',
				heading: 'Audit scope',
				items: [
					{
						name: 'Memory scope folder',
						desc: 'Optional folder to audit. Leave empty to audit all notes with memory frontmatter across the vault.',
						control: {
							type: 'text',
							key: 'scopeFolder',
							defaultValue: DEFAULT_SETTINGS.scopeFolder,
							placeholder: 'Memory',
						},
					},
					{
						name: 'Include untyped notes in scope folder',
						desc: 'Flag notes inside the scope folder that lack memory frontmatter as unverified facts.',
						control: {
							type: 'toggle',
							key: 'includeUntypedInScope',
							defaultValue: DEFAULT_SETTINGS.includeUntypedInScope,
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Decay TTL thresholds (days)',
				items: [
					this.ttlSliderItem('episodic', 'Episodic TTL (days)', 'Days before session or episodic notes become stale.', 1, 90, 1),
					this.ttlSliderItem('procedure', 'Procedure TTL (days)', 'Days before runbooks and procedural notes become stale.', 5, 365, 5),
					this.ttlSliderItem('preference', 'Preference TTL (days)', 'Days before user or agent preference notes become stale.', 5, 365, 5),
					this.ttlSliderItem('decision', 'Decision TTL (days)', 'Days before architecture or product decisions become stale.', 10, 730, 10),
					this.ttlSliderItem('fact', 'Fact TTL (days)', 'Days before long-term semantic facts become stale.', 10, 730, 10),
				],
			},
			{
				type: 'group',
				heading: 'Archive, contradictions, and reports (Pro)',
				items: [
					{
						name: 'Archive folder',
						desc: 'Target folder for batch archiving expired and superseded notes.',
						control: {
							type: 'text',
							key: 'archiveFolder',
							defaultValue: DEFAULT_SETTINGS.archiveFolder,
							placeholder: 'Archive/Memory',
						},
					},
					{
						name: 'Contradiction confidence spread',
						desc: 'Minimum confidence difference (0.10 to 0.90) between active notes on the same subject to flag a conflict.',
						control: {
							type: 'slider',
							key: 'confidenceSpreadThreshold',
							defaultValue: DEFAULT_SETTINGS.confidenceSpreadThreshold,
							min: 0.1,
							max: 0.9,
							step: 0.05,
						},
					},
					{
						name: 'Bases dashboard path',
						desc: 'Vault path written when generating the Bases (.base) memory health dashboard.',
						control: {
							type: 'text',
							key: 'basesDashboardPath',
							defaultValue: DEFAULT_SETTINGS.basesDashboardPath,
							placeholder: 'Memory Health.base',
						},
					},
					{
						name: 'Markdown health report path',
						desc: 'Vault path written when exporting the Markdown memory health report.',
						control: {
							type: 'text',
							key: 'markdownReportPath',
							defaultValue: DEFAULT_SETTINGS.markdownReportPath,
							placeholder: 'Memory Health Report.md',
						},
					},
					{
						name: 'CSV health report path',
						desc: 'Vault path written when exporting the CSV decay-score report.',
						control: {
							type: 'text',
							key: 'csvReportPath',
							defaultValue: DEFAULT_SETTINGS.csvReportPath,
							placeholder: 'memory-health-report.csv',
						},
					},
					{
						name: 'Interactive pro demos',
						desc: 'Preview batch archiving, contradiction detection, Bases dashboard YAML, and CSV exports on sample notes.',
						render: (setting) => {
							setting.addButton((btn) =>
								btn.setButtonText('What pro adds').onClick(() => {
									this.openWhatPro();
								}),
							);
						},
					},
				],
			},
			...(this.pro.isPro()
				? []
				: [
						proValueCardSettingItem({
							pluginId: PLUGIN_ID,
							surface: 'settings',
							detail: 'Unlock batch archiving with undo, local contradiction detection, Bases .base dashboards, and CSV or Markdown health reports.',
							onWhatPro: this.openWhatPro,
						}),
					]),
			...sponsorsSettingItems(this.pro, PRO_UI),
		];
	}

	private ttlSliderItem(
		key: keyof DecayTtlMap,
		name: string,
		desc: string,
		min: number,
		max: number,
		step: number,
	): SettingGroupItem {
		return {
			name,
			desc,
			render: (setting) => {
				const valueLabel = setting.controlEl.createSpan({
					cls: 'mda-ttl-value',
					text: `${this.plugin.settings.ttlDays[key]}d`,
				});
				setting.addSlider((slider) => {
					slider
						.setLimits(min, max, step)
						.setValue(this.plugin.settings.ttlDays[key])
						.onChange((val) => {
							valueLabel.setText(`${val}d`);
							this.plugin.settings.ttlDays[key] = val;
							void this.plugin.saveSettings();
						});
				});
			},
		};
	}
}
