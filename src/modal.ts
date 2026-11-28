import { Modal, Notice, TFile, type App } from 'obsidian';
import {
	MEMORY_TYPES,
	auditMemoryNotes,
	formatIsoDate,
	type DecayStatus,
	type MemoryAuditRecord,
	type MemoryType,
	type VaultAuditReport,
} from './engine';
import { PLUGIN_ID, isPro } from './pro';
import { renderProValueCard } from './pro-ui';
import type { MemoryDecayAuditorSettings } from './settings';
import { collectMemoryNotes, verifyNoteToday } from './vault-io';

type StatusFilter = 'attention' | 'all' | DecayStatus;
type ModalTab = 'queue' | 'contradictions';

export interface ReviewModalCallbacks {
	onArchiveExpired: (report: VaultAuditReport) => Promise<void>;
	onGenerateBases: () => Promise<void>;
	onExportMarkdown: (report: VaultAuditReport) => Promise<void>;
	onExportCsv: (report: VaultAuditReport) => Promise<void>;
	onRequireContradictionsPro: () => boolean;
	onOpenWhatPro: () => void;
}

export class MemoryDecayReviewModal extends Modal {
	private report: VaultAuditReport | null = null;
	private activeTab: ModalTab = 'queue';
	private statusFilter: StatusFilter = 'attention';
	private typeFilter: 'all' | MemoryType = 'all';
	private isLoading = false;
	private isOpen = false;

	constructor(
		app: App,
		private readonly settings: MemoryDecayAuditorSettings,
		private readonly callbacks: ReviewModalCallbacks,
	) {
		super(app);
	}

	onOpen(): void {
		this.isOpen = true;
		this.modalEl.addClass('mda-modal');
		void this.refreshAudit();
	}

	onClose(): void {
		this.isOpen = false;
		this.contentEl.empty();
	}

	private async refreshAudit(): Promise<void> {
		this.isLoading = true;
		if (this.isOpen) this.render();
		try {
			const notes = await collectMemoryNotes(this.app);
			if (!this.isOpen) return;
			this.report = auditMemoryNotes(notes, {
				todayIso: formatIsoDate(new Date()),
				ttlDays: this.settings.ttlDays,
				scopeFolder: this.settings.scopeFolder,
				includeUntypedInScope: this.settings.includeUntypedInScope,
				archiveFolder: this.settings.archiveFolder,
				confidenceSpreadThreshold: this.settings.confidenceSpreadThreshold,
			});
		} finally {
			this.isLoading = false;
			if (this.isOpen) this.render();
		}
	}

	private filteredRecords(): MemoryAuditRecord[] {
		if (!this.report) return [];
		return this.report.records.filter((rec) => {
			if (this.statusFilter === 'attention' && rec.status === 'healthy') return false;
			if (
				this.statusFilter !== 'attention' &&
				this.statusFilter !== 'all' &&
				rec.status !== this.statusFilter
			) {
				return false;
			}
			if (this.typeFilter !== 'all' && rec.memoryType !== this.typeFilter) return false;
			return true;
		});
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();

		const header = contentEl.createDiv({ cls: 'mda-header' });
		header.createEl('h2', { text: 'Memory decay review' });
		const refreshBtn = header.createEl('button', { cls: 'mda-refresh-btn', text: 'Refresh' });
		refreshBtn.disabled = this.isLoading;
		refreshBtn.addEventListener('click', () => {
			void this.refreshAudit();
		});

		if (this.isLoading || !this.report) {
			contentEl.createEl('p', { cls: 'mda-loading', text: 'Auditing vault memory notes...' });
			return;
		}

		const report = this.report;
		const s = report.summary;

		// Summary bar
		const stats = contentEl.createDiv({ cls: 'mda-stats' });
		this.renderStatCard(stats, 'Health score', `${s.averageScore}/100`, 'mda-stat-score');
		this.renderStatCard(stats, 'Expired', String(s.expired), 'mda-stat-expired');
		this.renderStatCard(stats, 'Superseded', String(s.superseded), 'mda-stat-superseded');
		this.renderStatCard(stats, 'Stale', String(s.stale), 'mda-stat-stale');
		this.renderStatCard(stats, 'Unverified', String(s.unverified), 'mda-stat-unverified');
		this.renderStatCard(stats, 'Healthy', String(s.healthy), 'mda-stat-healthy');

		// Tab bar + filters
		const controls = contentEl.createDiv({ cls: 'mda-controls' });
		const tabs = controls.createDiv({ cls: 'mda-tabs' });
		const queueTab = tabs.createEl('button', {
			cls: this.activeTab === 'queue' ? 'mda-tab is-active' : 'mda-tab',
			text: `Review queue (${s.total})`,
		});
		queueTab.addEventListener('click', () => {
			this.activeTab = 'queue';
			this.render();
		});

		const contradictionsTab = tabs.createEl('button', {
			cls: this.activeTab === 'contradictions' ? 'mda-tab is-active' : 'mda-tab',
			text: isPro()
				? `Contradictions (${s.contradictionCount})`
				: `Contradictions (${s.contradictionCount}, Pro)`,
		});
		contradictionsTab.addEventListener('click', () => {
			if (!this.callbacks.onRequireContradictionsPro()) return;
			this.activeTab = 'contradictions';
			this.render();
		});

		if (this.activeTab === 'queue') {
			const filters = controls.createDiv({ cls: 'mda-filters' });
			const statusSelect = filters.createEl('select', { cls: 'mda-status-select' });
			const statusOptions: Array<[StatusFilter, string]> = [
				['attention', `Needs attention (${s.attentionCount})`],
				['expired', `Expired (${s.expired})`],
				['superseded', `Superseded (${s.superseded})`],
				['stale', `Stale (${s.stale})`],
				['unverified', `Unverified (${s.unverified})`],
				['healthy', `Healthy (${s.healthy})`],
				['all', `All notes (${s.total})`],
			];
			for (const [val, label] of statusOptions) {
				const opt = statusSelect.createEl('option', { value: val, text: label });
				if (val === this.statusFilter) opt.selected = true;
			}
			statusSelect.addEventListener('change', () => {
				this.statusFilter = statusSelect.value as StatusFilter;
				this.render();
			});

			const typeSelect = filters.createEl('select', { cls: 'mda-type-select' });
			const allOpt = typeSelect.createEl('option', { value: 'all', text: 'All memory types' });
			if (this.typeFilter === 'all') allOpt.selected = true;
			for (const mt of MEMORY_TYPES) {
				const opt = typeSelect.createEl('option', { value: mt, text: mt });
				if (mt === this.typeFilter) opt.selected = true;
			}
			typeSelect.addEventListener('change', () => {
				this.typeFilter = typeSelect.value as 'all' | MemoryType;
				this.render();
			});
		}

		// Main body
		const list = contentEl.createDiv({ cls: 'mda-list' });
		if (this.activeTab === 'queue') {
			this.renderQueue(list);
		} else {
			this.renderContradictions(list, report);
		}

		// Action bar (Pro utilities)
		const actionBar = contentEl.createDiv({ cls: 'mda-actions' });
		const archiveBtn = actionBar.createEl('button', {
			cls: 'mda-archive-btn',
			text: isPro() ? 'Archive expired / superseded' : 'Archive expired / superseded (Pro)',
		});
		archiveBtn.addEventListener('click', () => {
			if (!isPro()) {
				void this.callbacks.onArchiveExpired(report);
				return;
			}
			void this.callbacks.onArchiveExpired(report).then(() => {
				if (this.isOpen) void this.refreshAudit();
			});
		});

		const basesBtn = actionBar.createEl('button', {
			cls: 'mda-bases-btn',
			text: isPro() ? 'Generate .base dashboard' : 'Generate .base dashboard (Pro)',
		});
		basesBtn.addEventListener('click', () => {
			void this.callbacks.onGenerateBases();
		});

		const mdBtn = actionBar.createEl('button', {
			cls: 'mda-md-report-btn',
			text: isPro() ? 'Export Markdown report' : 'Export Markdown report (Pro)',
		});
		mdBtn.addEventListener('click', () => {
			void this.callbacks.onExportMarkdown(report);
		});

		const csvBtn = actionBar.createEl('button', {
			cls: 'mda-csv-report-btn',
			text: isPro() ? 'Export CSV report' : 'Export CSV report (Pro)',
		});
		csvBtn.addEventListener('click', () => {
			void this.callbacks.onExportCsv(report);
		});

		if (!isPro()) {
			renderProValueCard(contentEl, {
				pluginId: PLUGIN_ID,
				surface: 'review-modal',
				detail: 'Unlock batch archiving with undo, local contradiction detection, Bases .base dashboards, and CSV or Markdown health reports.',
				onWhatPro: () => {
					this.close();
					this.callbacks.onOpenWhatPro();
				},
			});
		}
	}

	private renderStatCard(parent: HTMLElement, label: string, value: string, cls: string): void {
		const card = parent.createDiv({ cls: `mda-stat ${cls}` });
		card.createDiv({ cls: 'mda-stat-value', text: value });
		card.createDiv({ cls: 'mda-stat-label', text: label });
	}

	private renderQueue(list: HTMLElement): void {
		const items = this.filteredRecords();
		if (items.length === 0) {
			list.createEl('p', {
				cls: 'mda-empty',
				text: 'No memory notes match the current filter.',
			});
			return;
		}

		for (const rec of items) {
			const row = list.createDiv({ cls: `mda-row mda-status-${rec.status}` });
			const info = row.createDiv({ cls: 'mda-row-info' });

			const titleRow = info.createDiv({ cls: 'mda-row-title-line' });
			const link = titleRow.createEl('a', {
				cls: 'mda-note-link',
				text: rec.title,
				href: '#',
			});
			link.addEventListener('click', (ev) => {
				ev.preventDefault();
				const file = this.app.vault.getAbstractFileByPath(rec.path);
				if (file instanceof TFile) {
					void this.app.workspace.getLeaf(false).openFile(file);
					this.close();
				}
			});

			titleRow.createSpan({
				cls: `mda-badge mda-badge-status mda-badge-${rec.status}`,
				text: rec.status,
			});
			titleRow.createSpan({
				cls: 'mda-badge mda-badge-type',
				text: rec.memoryType,
			});
			titleRow.createSpan({
				cls: 'mda-badge mda-badge-score',
				text: `Score ${rec.decayScore}`,
			});

			info.createDiv({ cls: 'mda-row-path', text: rec.path });
			info.createDiv({
				cls: 'mda-row-reason',
				text: rec.reasons.join(' '),
			});

			const rowActions = row.createDiv({ cls: 'mda-row-actions' });
			if (rec.status === 'expired' || rec.status === 'superseded') {
				const openBtn = rowActions.createEl('button', {
					cls: 'mda-open-btn',
					text: 'Open note',
				});
				openBtn.addEventListener('click', () => {
					const file = this.app.vault.getAbstractFileByPath(rec.path);
					if (file instanceof TFile) {
						void this.app.workspace.getLeaf(false).openFile(file);
						this.close();
					} else {
						new Notice(`Could not find note: ${rec.path}`);
					}
				});
			} else {
				const verifyBtn = rowActions.createEl('button', {
					cls: 'mda-verify-btn mod-cta',
					text: 'Mark verified today',
				});
				verifyBtn.addEventListener('click', () => {
					const file = this.app.vault.getAbstractFileByPath(rec.path);
					if (!(file instanceof TFile)) {
						new Notice(`Could not find note: ${rec.path}`);
						return;
					}
					verifyBtn.disabled = true;
					void verifyNoteToday(this.app, file)
						.then((todayIso) => {
							new Notice(`Marked ${rec.title} verified (${todayIso}).`);
							return this.refreshAudit();
						})
						.catch((err) => {
							const msg = err instanceof Error ? err.message : String(err);
							new Notice(`Verification failed: ${msg}`);
							verifyBtn.disabled = false;
						});
				});
			}
		}
	}

	private renderContradictions(list: HTMLElement, report: VaultAuditReport): void {
		if (report.contradictions.length === 0) {
			list.createEl('p', {
				cls: 'mda-empty',
				text: 'No local contradictions or broken superseded chains found.',
			});
			return;
		}

		for (const finding of report.contradictions) {
			const row = list.createDiv({ cls: `mda-row mda-finding-${finding.severity}` });
			const info = row.createDiv({ cls: 'mda-row-info' });
			const titleRow = info.createDiv({ cls: 'mda-row-title-line' });
			titleRow.createSpan({
				cls: `mda-badge mda-badge-${finding.severity}`,
				text: finding.kind,
			});
			titleRow.createEl('strong', { text: finding.subjectKey });
			info.createDiv({ cls: 'mda-row-reason', text: finding.message });
			info.createDiv({
				cls: 'mda-row-path',
				text: finding.paths.join(' · '),
			});
		}
	}
}
