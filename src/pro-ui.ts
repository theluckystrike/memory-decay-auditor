import { Modal, Notice, type App, type Setting, type SettingDefinitionItem } from 'obsidian';
import type { SponsorsManager } from './license/index';

export interface WhatProDemoFeature {
	id: string;
	line: string;
	demo: (el: HTMLElement) => void;
}

export interface WhatProConfig {
	pluginId: string;
	pluginName: string;
	features: WhatProDemoFeature[];
	priceText: string;
}

/** Helper to render structured demo output inside a What Pro adds feature row. */
export function demoText(el: HTMLElement, heading: string, body: string): void {
	el.empty();
	el.createEl('p', { cls: 'pf-whatpro-demo-head', text: heading });
	el.createEl('pre', { cls: 'pf-whatpro-demo-pre', text: body });
}

/** Builds an attributed /pro/go URL on notemods.com (no hardcoded Sponsors URLs). */
export function buildProGoUrl(pluginId: string, surface: string): string {
	return `https://notemods.com/pro/go?p=${encodeURIComponent(pluginId)}&s=${encodeURIComponent(surface)}`;
}

/** Renders the contextual ProValueCard inside a modal or settings container. */
export function renderProValueCard(
	containerEl: HTMLElement,
	options: {
		pluginId: string;
		surface: string;
		detail: string;
		onWhatPro?: () => void;
	},
): HTMLElement {
	const card = containerEl.createDiv({ cls: 'pf-pro-value-card' });
	const copy = card.createDiv({ cls: 'pf-pro-value-copy' });
	copy.createEl('strong', {
		cls: 'pf-pro-value-title',
		text: 'One payment unlocks pro across 170+ plugins',
	});
	copy.createEl('p', { cls: 'pf-pro-value-detail', text: options.detail });

	const actions = card.createDiv({ cls: 'pf-pro-value-actions' });
	const upgradeBtn = actions.createEl('button', {
		cls: 'mod-cta',
		text: 'Upgrade to pro',
	});
	upgradeBtn.addEventListener('click', () => {
		window.open(buildProGoUrl(options.pluginId, options.surface));
	});

	if (options.onWhatPro) {
		const whatBtn = actions.createEl('button', { text: 'What pro adds' });
		whatBtn.addEventListener('click', () => {
			options.onWhatPro?.();
		});
	}

	return card;
}

/** Returns a SettingDefinitionItem that renders the ProValueCard inside Settings. */
export function proValueCardSettingItem(options: {
	pluginId: string;
	surface: string;
	detail: string;
	onWhatPro: () => void;
}): SettingDefinitionItem {
	return {
		name: 'NoteMods Pro',
		render: (setting: Setting) => {
			setting.infoEl.remove();
			setting.controlEl.addClass('pf-pro-value-host');
			renderProValueCard(setting.controlEl, options);
		},
	};
}

/** Shows a Pro notice with an Upgrade button and a clickable What Pro adds link. */
export function showProNoticeWithWhatPro(
	lead: string,
	openWhatPro: () => void,
	upgradeUrl: string,
): Notice {
	let notice: Notice | null = null;
	const frag = createFragment((f) => {
		f.createDiv({ text: lead });
		const actions = f.createDiv({ cls: 'pf-pro-notice-actions' });
		const whatWrap = actions.createSpan({ cls: 'pf-pro-notice-whatpro' });
		const whatLink = whatWrap.createEl('a', { text: 'What pro adds', href: '#' });
		whatLink.addEventListener('click', (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			notice?.hide();
			openWhatPro();
		});
		actions.appendText(' · ');
		const upWrap = actions.createSpan({ cls: 'pf-pro-notice-upgrade' });
		const upLink = upWrap.createEl('a', { text: 'Upgrade to pro', href: upgradeUrl });
		upLink.setAttr('target', '_blank');
		upLink.setAttr('rel', 'noopener noreferrer');
	});
	notice = new Notice(frag, 8000);
	return notice;
}

/** Modal displaying all Pro features with interactive local demos. */
export class WhatProAddsModal extends Modal {
	constructor(
		app: App,
		private readonly pro: SponsorsManager,
		private readonly config: WhatProConfig,
		private readonly openSettings: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { modalEl, contentEl } = this;
		modalEl.addClass('pf-whatpro');
		contentEl.empty();

		contentEl.createEl('h2', { text: `${this.config.pluginName}: What Pro adds` });

		const active = this.pro.isPro();
		contentEl.createEl('p', {
			cls: 'pf-whatpro-status',
			text: active
				? 'Pro is active on this device.'
				: `Pro is off. ${this.config.priceText}`,
		});

		const list = contentEl.createDiv({ cls: 'pf-whatpro-list' });
		for (const feat of this.config.features) {
			const row = list.createDiv({ cls: 'pf-whatpro-feature' });
			const head = row.createDiv({ cls: 'pf-whatpro-feature-head' });
			head.createSpan({ cls: 'pf-whatpro-feature-line', text: feat.line });
			const tryBtn = head.createEl('button', { text: 'Try it' });
			const demoBox = row.createDiv({ cls: 'pf-whatpro-demo' });

			tryBtn.addEventListener('click', () => {
				try {
					feat.demo(demoBox);
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					demoBox.empty();
					demoBox.createEl('p', { text: `Demo could not run: ${msg}` });
				}
			});
		}

		if (!active) {
			const footer = contentEl.createDiv({ cls: 'pf-whatpro-footer' });
			const buyBtn = footer.createEl('button', {
				cls: 'mod-cta',
				text: 'Sponsor $29 once',
			});
			buyBtn.addEventListener('click', () => {
				window.open(buildProGoUrl(this.config.pluginId, 'what-pro'));
			});

			const signInBtn = footer.createEl('button', { text: 'Sign in with GitHub' });
			signInBtn.addEventListener('click', () => {
				this.close();
				this.openSettings();
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
