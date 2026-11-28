// Pro facade through GitHub Sponsors and attributed /pro/go links.
// product.yaml pro: holds the matching values; fx check compares them.
import type { SponsorsConfig, SponsorsManager } from './license/index';
import type { Notice } from 'obsidian';
import { showProNoticeWithWhatPro } from './pro-ui';

export const PLUGIN_ID = 'memory-decay-auditor';
export const PRO_LABEL = 'Pro';
export const UPGRADE_COMMAND_ID = 'upgrade-to-pro';
export const UPGRADE_COMMAND_NAME = `Upgrade to ${PRO_LABEL}`;

export const SPONSORS: SponsorsConfig = {
	// Public client id of the seller's OAuth App (device flow on, no client secret anywhere).
	clientId: 'Ov23lic5UPGPZqhBlBGg',
	sponsorLogin: 'theluckystrike',
	minMonthlyUsd: 5,
	oneTimeUsd: 15,
	// 0 = a one-time sponsorship turns Pro on for life.
	oneTimeMonths: 0,
	// Read-only profile access: the sponsorship tier fields need it. No repository or write access.
	scope: 'read:user',
};

export const PRO_UI = {
	proSummary:
		'Pro adds batch archiving of expired and superseded notes with an undo log, local contradiction and duplicate-claim detection, a Bases .base memory health dashboard generator, and CSV or Markdown decay-score health reports.',
	priceText: 'Sponsor $5 a month, or $15 once. When you have paid $15 in total, Pro stays on.',
};

export const ARCHIVE_PRO_LEAD = `Batch archiving expired and superseded notes with an undo log is a ${PRO_LABEL} feature.`;
export const CONTRADICTIONS_PRO_LEAD = `Local contradiction and duplicate-claim detection is a ${PRO_LABEL} feature.`;
export const BASES_DASHBOARD_PRO_LEAD = `Generating a Bases (.base) memory health dashboard is a ${PRO_LABEL} feature.`;
export const HEALTH_REPORT_PRO_LEAD = `Exporting decay-score CSV and Markdown health reports is a ${PRO_LABEL} feature.`;

type ProListener = () => void;

let manager: SponsorsManager | null = null;
let unbindManager: (() => void) | null = null;
let whatPro: (() => void) | null = null;
const listeners = new Set<ProListener>();

/** True when Pro features are active. Reads cached state and never sends a network request. */
export function isPro(): boolean {
	return manager?.isPro() ?? false;
}

/** Subscribes to Pro state changes and returns a cleanup callback. */
export function onProChange(cb: ProListener): () => void {
	listeners.add(cb);
	return () => {
		listeners.delete(cb);
	};
}

/** Connects the facade to the plugin's GitHub Sponsors manager. */
export function bindPro(pro: SponsorsManager): void {
	unbindManager?.();
	manager = pro;
	unbindManager = pro.onChange(() => {
		for (const cb of [...listeners]) cb();
	});
}

/** Connects the callback that opens the What Pro adds modal from Pro notices. */
export function bindWhatPro(open: (() => void) | null): void {
	whatPro = open;
}

/** Disconnects the manager and listeners on plugin unload. */
export function resetPro(): void {
	unbindManager?.();
	unbindManager = null;
	manager = null;
	whatPro = null;
	listeners.clear();
}

/** Builds a clean /pro/go?p=memory-decay-auditor&s=<surface> URL (never a hardcoded Sponsors URL). */
export function proGoUrl(surface: string): string {
	return `https://notemods.com/pro/go?p=${encodeURIComponent(PLUGIN_ID)}&s=${encodeURIComponent(surface)}`;
}

/** Opens the attributed /pro/go upgrade page in the system browser. */
export function openUpgradePage(surface = 'command'): string {
	const url = proGoUrl(surface);
	window.open(url);
	return url;
}

/** Shows a Pro notice with an upgrade link and a What Pro adds link. */
export function proNotice(lead: string): Notice {
	return showProNoticeWithWhatPro(lead, () => whatPro?.(), proGoUrl('notice'));
}
