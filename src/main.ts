import { Notice, Plugin, TFile } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import {
	auditMemoryNotes,
	formatIsoDate,
	generateBasesDashboard,
	generateCsvReport,
	generateMarkdownReport,
	planArchiveMoves,
	type VaultAuditReport,
} from './engine';
import { MemoryDecayReviewModal } from './modal';
import {
	ARCHIVE_PRO_LEAD,
	BASES_DASHBOARD_PRO_LEAD,
	CONTRADICTIONS_PRO_LEAD,
	HEALTH_REPORT_PRO_LEAD,
	SPONSORS,
	UPGRADE_COMMAND_ID,
	UPGRADE_COMMAND_NAME,
	bindPro,
	bindWhatPro,
	isPro,
	openUpgradePage,
	proNotice,
	resetPro,
} from './pro';
import { WhatProAddsModal } from './pro-ui';
import {
	DEFAULT_SETTINGS,
	MemoryDecayAuditorSettingTab,
	normalizeSettings,
	type MemoryDecayAuditorSettings,
} from './settings';
import {
	collectAllVaultPaths,
	collectMemoryNotes,
	executeArchivePlan,
	undoArchiveBatch,
	verifyNoteToday,
	writeVaultTextFile,
} from './vault-io';
import { WHAT_PRO_CONFIG } from './what-pro';

interface ObsidianSettingManager {
	open(): void;
	openTabById(id: string): void;
}

export default class MemoryDecayAuditorPlugin extends Plugin {
	settings: MemoryDecayAuditorSettings = { ...DEFAULT_SETTINGS };
	pro!: SponsorsManager;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		this.pro.init();
		bindPro(this.pro);
		bindWhatPro(() => this.openWhatProAdds());

		this.app.workspace.onLayoutReady(() => {
			void this.pro.refresh();
		});

		this.addSettingTab(
			new MemoryDecayAuditorSettingTab(this.app, this, this.pro, () => this.openWhatProAdds()),
		);

		this.addCommand({
			id: 'open-memory-decay-review',
			name: 'Open memory decay review',
			callback: () => {
				this.openReviewModal();
			},
		});

		this.addCommand({
			id: 'mark-active-note-verified-today',
			name: 'Mark active note verified today',
			callback: () => {
				void this.markActiveNoteVerified();
			},
		});

		this.addCommand({
			id: 'archive-expired-and-superseded',
			name: 'Archive expired and superseded notes',
			callback: () => {
				void this.archiveExpiredAndSuperseded();
			},
		});

		this.addCommand({
			id: 'undo-last-archive-batch',
			name: 'Undo last memory archive batch',
			callback: () => {
				void this.undoLastArchiveBatch();
			},
		});

		this.addCommand({
			id: 'generate-bases-health-dashboard',
			name: 'Generate bases memory health dashboard',
			callback: () => {
				void this.generateBasesHealthDashboard();
			},
		});

		this.addCommand({
			id: 'export-memory-health-markdown',
			name: 'Export memory health report (Markdown)',
			callback: () => {
				void this.exportMarkdownReport();
			},
		});

		this.addCommand({
			id: 'export-memory-health-csv',
			name: 'Export memory health report (CSV)',
			callback: () => {
				void this.exportCsvReport();
			},
		});

		this.addCommand({
			id: 'what-pro-adds',
			name: 'What pro adds',
			callback: () => {
				this.openWhatProAdds();
			},
		});

		this.addCommand({
			id: UPGRADE_COMMAND_ID,
			name: UPGRADE_COMMAND_NAME,
			callback: () => {
				openUpgradePage('command');
			},
		});
	}

	onunload(): void {
		resetPro();
	}

	openReviewModal(): void {
		new MemoryDecayReviewModal(this.app, this.settings, {
			onArchiveExpired: (report) => this.archiveExpiredAndSuperseded(report),
			onGenerateBases: () => this.generateBasesHealthDashboard(),
			onExportMarkdown: (report) => this.exportMarkdownReport(report),
			onExportCsv: (report) => this.exportCsvReport(report),
			onRequireContradictionsPro: () => this.requireProContradictions(),
			onOpenWhatPro: () => this.openWhatProAdds(),
		}).open();
	}

	openWhatProAdds(): void {
		new WhatProAddsModal(this.app, this.pro, WHAT_PRO_CONFIG, () => {
			const setting = (this.app as unknown as { setting?: ObsidianSettingManager }).setting;
			setting?.open();
			setting?.openTabById(this.manifest.id);
		}).open();
	}

	requireProArchive(): boolean {
		if (isPro()) return true;
		proNotice(ARCHIVE_PRO_LEAD);
		return false;
	}

	requireProContradictions(): boolean {
		if (isPro()) return true;
		proNotice(CONTRADICTIONS_PRO_LEAD);
		return false;
	}

	requireProBasesDashboard(): boolean {
		if (isPro()) return true;
		proNotice(BASES_DASHBOARD_PRO_LEAD);
		return false;
	}

	requireProHealthReport(): boolean {
		if (isPro()) return true;
		proNotice(HEALTH_REPORT_PRO_LEAD);
		return false;
	}

	async runAudit(): Promise<VaultAuditReport> {
		const notes = await collectMemoryNotes(this.app);
		return auditMemoryNotes(notes, {
			todayIso: formatIsoDate(new Date()),
			ttlDays: this.settings.ttlDays,
			scopeFolder: this.settings.scopeFolder,
			includeUntypedInScope: this.settings.includeUntypedInScope,
			archiveFolder: this.settings.archiveFolder,
			confidenceSpreadThreshold: this.settings.confidenceSpreadThreshold,
		});
	}

	async markActiveNoteVerified(): Promise<void> {
		const file = this.app.workspace.getActiveFile();
		if (!(file instanceof TFile) || file.extension !== 'md') {
			new Notice('Open a Markdown note to mark it verified.');
			return;
		}
		try {
			const todayIso = await verifyNoteToday(this.app, file);
			new Notice(`Updated last_verified to ${todayIso} in ${file.basename}.`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Could not verify note: ${msg}`);
		}
	}

	async archiveExpiredAndSuperseded(existingReport?: VaultAuditReport): Promise<void> {
		if (!this.requireProArchive()) return;
		try {
			const report = existingReport ?? (await this.runAudit());
			const existingPaths = collectAllVaultPaths(this.app);
			const moves = planArchiveMoves(report.records, this.settings.archiveFolder, existingPaths);
			if (moves.length === 0) {
				new Notice('No expired or superseded memory notes to archive.');
				return;
			}
			const { batch, failed } = await executeArchivePlan(
				this.app,
				moves,
				this.settings.archiveFolder,
			);
			if (batch.moves.length > 0) {
				this.settings.lastUndoBatch = batch;
				await this.saveSettings();
			}
			new Notice(
				`Archived ${batch.moves.length} note(s) to ${batch.archiveFolder}${failed > 0 ? ` (${failed} failed)` : ''}. Run "Undo last memory archive batch" to restore.`,
			);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Archive failed: ${msg}`);
		}
	}

	async undoLastArchiveBatch(): Promise<void> {
		if (!this.requireProArchive()) return;
		const batch = this.settings.lastUndoBatch;
		if (!batch || batch.moves.length === 0) {
			new Notice('No archive batch available to undo.');
			return;
		}
		try {
			const res = await undoArchiveBatch(this.app, batch);
			this.settings.lastUndoBatch = null;
			await this.saveSettings();
			new Notice(
				`Restored ${res.restored} note(s)${res.skipped > 0 ? ` (${res.skipped} skipped)` : ''}.`,
			);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Undo failed: ${msg}`);
		}
	}

	async generateBasesHealthDashboard(): Promise<void> {
		if (!this.requireProBasesDashboard()) return;
		try {
			const yaml = generateBasesDashboard({
				scopeFolder: this.settings.scopeFolder,
				archiveFolder: this.settings.archiveFolder,
				todayIso: formatIsoDate(new Date()),
			});
			const path = this.settings.basesDashboardPath.trim() || DEFAULT_SETTINGS.basesDashboardPath;
			const file = await writeVaultTextFile(this.app, path, yaml);
			new Notice(`Generated Bases dashboard at ${file.path}.`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Could not generate Bases dashboard: ${msg}`);
		}
	}

	async exportMarkdownReport(existingReport?: VaultAuditReport): Promise<void> {
		if (!this.requireProHealthReport()) return;
		try {
			const report = existingReport ?? (await this.runAudit());
			const md = generateMarkdownReport(report);
			const path = this.settings.markdownReportPath.trim() || DEFAULT_SETTINGS.markdownReportPath;
			const file = await writeVaultTextFile(this.app, path, md);
			new Notice(`Exported Markdown health report to ${file.path}.`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Could not export Markdown report: ${msg}`);
		}
	}

	async exportCsvReport(existingReport?: VaultAuditReport): Promise<void> {
		if (!this.requireProHealthReport()) return;
		try {
			const report = existingReport ?? (await this.runAudit());
			const csv = generateCsvReport(report);
			const path = this.settings.csvReportPath.trim() || DEFAULT_SETTINGS.csvReportPath;
			const file = await writeVaultTextFile(this.app, path, csv);
			new Notice(`Exported CSV health report to ${file.path}.`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(`Could not export CSV report: ${msg}`);
		}
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings(
			(await this.loadData()) as Partial<MemoryDecayAuditorSettings> | null,
		);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}

export const NOTEMODS_TIER2_META = { cutoff: '2026-12-04T00:00:00Z', oneTimeTier: 690565, monthlyTier: 690564, oneTimeUsd: 29, monthlyUsd: 9 };
