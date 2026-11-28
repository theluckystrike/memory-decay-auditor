import { browser, expect } from '@wdio/globals';
import { pluginId, reloadPlugin } from './load';

describe(`${pluginId} smoke test`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('renders the plugin settings tab with free TTLs, Pro controls, and Pro Value Card', async function () {
		const text = await browser.executeObsidian(async ({ app }, id) => {
			const setting = (
				app as unknown as {
					setting: { open(): void; openTabById(tabId: string): void; close(): void };
				}
			).setting;
			setting.open();
			setting.openTabById(id);
			try {
				for (let i = 0; i < 40; i++) {
					const el = activeDocument.querySelector(
						'.modal.mod-settings .vertical-tab-content, .vertical-tab-content',
					);
					const t = el?.textContent ?? '';
					if (t.includes('Episodic TTL (days)') && t.includes('What pro adds')) return t;
					await new Promise((r) => setTimeout(r, 100));
				}
				const el = activeDocument.querySelector(
					'.modal.mod-settings .vertical-tab-content, .vertical-tab-content',
				);
				return el?.textContent ?? '';
			} finally {
				setting.close();
			}
		}, pluginId);

		expect(text).toContain('Memory scope folder');
		expect(text).toContain('Episodic TTL (days)');
		expect(text).toContain('Fact TTL (days)');
		expect(text).toContain('Archive folder');
		expect(text).toContain('Bases dashboard path');
		expect(text).toContain('One payment unlocks pro across 170+ plugins');
		expect(text).toContain('What pro adds');
	});

	it('opens the review modal, displays decayed notes, and marks a note verified atomically', async function () {
		await browser.executeObsidianCommand(`${pluginId}:open-memory-decay-review`);
		await browser.$('.modal.mda-modal .mda-list').waitForExist({ timeout: 10000 });

		await browser.waitUntil(
			async () => {
				const count = await browser.execute(
					() => document.querySelectorAll('.modal.mda-modal .mda-row').length,
				);
				return count >= 3;
			},
			{ timeout: 10000, timeoutMsg: 'Audit rows did not render in review modal' },
		);

		const state = await browser.execute(() => {
			const modal = document.querySelector('.modal.mda-modal');
			return {
				text: modal?.textContent ?? '',
				proCard: modal?.querySelector('.pf-pro-value-card') !== null,
			};
		});

		expect(state.text).toContain('Q3 Migration Checklist');
		expect(state.text).toContain('Legacy HS256 Policy');
		expect(state.text).toContain('Canary Deploy Runbook');
		expect(state.text).toContain('Coding Agent Style Preference');
		expect(state.proCard).toBe(true);

		// Click Mark verified today on Canary Deploy Runbook
		await browser.execute(() => {
			const rows = Array.from(document.querySelectorAll('.modal.mda-modal .mda-row'));
			const target = rows.find((r) => (r.textContent ?? '').includes('Canary Deploy Runbook'));
			const btn = target?.querySelector<HTMLButtonElement>('.mda-verify-btn');
			if (!btn) throw new Error('Verify button for Canary Deploy Runbook not found');
			btn.click();
		});

		await browser.waitUntil(
			async () =>
				browser.executeObsidian(async ({ app }) => {
					const f = app.vault.getFileByPath('Memory/Canary Deploy Runbook.md');
					if (!f) return false;
					const content = await app.vault.read(f);
					return (
						!content.includes('last_verified: 2026-06-10') &&
						content.includes('# last drill') &&
						content.includes('# Deployment runbook')
					);
				}),
			{ timeout: 10000, timeoutMsg: 'Canary Deploy Runbook was not atomically verified' },
		);

		await browser.keys('Escape');
		await browser.$('.modal.mda-modal').waitForExist({ timeout: 5000, reverse: true });
	});

	it('runs Pro archive + undo, Bases dashboard, and Markdown/CSV reports when Pro is active', async function () {
		await browser.executeObsidian(async ({ app }, id) => {
			interface Pro {
				opts: { http: unknown };
				refreshNow(): Promise<void>;
				signOut(): void;
			}
			const p = (app as unknown as { plugins: { plugins: Record<string, { pro: Pro }> } })
				.plugins.plugins[id]!;
			p.pro.opts.http = () =>
				Promise.resolve({
					status: 200,
					json: {
						data: {
							viewer: { login: 'e2e-pro' },
							user: {
								sponsorshipForViewerAsSponsor: {
									isActive: true,
									isOneTimePayment: false,
									tier: { name: '$5 a month', monthlyPriceInCents: 500 },
								},
							},
						},
					},
				});
			app.secretStorage.setSecret(`${id}-github-token`, 'gho_' + '0'.repeat(36));
			await p.pro.refreshNow();
		}, pluginId);

		try {
			await browser.executeObsidianCommand(`${pluginId}:generate-bases-health-dashboard`);
			await browser.executeObsidianCommand(`${pluginId}:export-memory-health-markdown`);
			await browser.executeObsidianCommand(`${pluginId}:export-memory-health-csv`);

			await browser.waitUntil(
				async () =>
					browser.executeObsidian(async ({ app }) => {
						const baseFile = app.vault.getFileByPath('Memory Health.base');
						const mdFile = app.vault.getFileByPath('Memory Health Report.md');
						const csvFile = app.vault.getFileByPath('memory-health-report.csv');
						if (!baseFile || !mdFile || !csvFile) return false;
						const baseText = await app.vault.read(baseFile);
						const mdText = await app.vault.read(mdFile);
						const csvText = await app.vault.read(csvFile);
						return (
							baseText.includes('Attention queue') &&
							mdText.includes('# Memory Health Report') &&
							mdText.includes('conflicting-confidence') &&
							csvText.includes('path,title,memory_type,status,decay_score')
						);
					}),
				{ timeout: 10000, timeoutMsg: 'Pro dashboard and reports were not generated' },
			);

			// Archive expired and superseded notes, then undo
			await browser.executeObsidianCommand(`${pluginId}:archive-expired-and-superseded`);
			await browser.waitUntil(
				async () =>
					browser.executeObsidian(({ app }) => {
						const moved = app.vault.getFileByPath(
							'Archive/Memory/Memory/Q3 Migration Checklist.md',
						);
						const orig = app.vault.getFileByPath('Memory/Q3 Migration Checklist.md');
						return Boolean(moved) && !orig;
					}),
				{ timeout: 10000, timeoutMsg: 'Expired note was not moved to archive folder' },
			);

			await browser.executeObsidianCommand(`${pluginId}:undo-last-archive-batch`);
			await browser.waitUntil(
				async () =>
					browser.executeObsidian(({ app }) => {
						const restored = app.vault.getFileByPath('Memory/Q3 Migration Checklist.md');
						return Boolean(restored);
					}),
				{ timeout: 10000, timeoutMsg: 'Undo did not restore archived note' },
			);
		} finally {
			await browser.executeObsidian(({ app }, id) => {
				const p = (
					app as unknown as {
						plugins: { plugins: Record<string, { pro: { signOut(): void } }> };
					}
				).plugins.plugins[id]!;
				p.pro.signOut();
			}, pluginId);
		}
	});
});
