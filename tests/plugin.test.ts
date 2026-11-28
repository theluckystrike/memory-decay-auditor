import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import { PLUGIN_ID, PRO_UI, SPONSORS, proGoUrl } from '../src/pro';
import { WHAT_PRO_FEATURES } from '../src/what-pro';

describe('memory-decay-auditor settings and Pro facade', () => {
	it('normalizes missing and out-of-range settings safely', () => {
		const norm = normalizeSettings({
			scopeFolder: '  Memory  ',
			ttlDays: {
				episodic: -5,
				procedure: 99999,
				preference: Number.NaN,
				decision: 90,
				fact: 200,
			},
			confidenceSpreadThreshold: 5,
			archiveFolder: '   ',
		});

		expect(norm.scopeFolder).toBe('Memory');
		expect(norm.ttlDays.episodic).toBe(1);
		expect(norm.ttlDays.procedure).toBe(3650);
		expect(norm.ttlDays.preference).toBe(DEFAULT_SETTINGS.ttlDays.preference);
		expect(norm.ttlDays.decision).toBe(90);
		expect(norm.ttlDays.fact).toBe(200);
		expect(norm.confidenceSpreadThreshold).toBe(0.9);
		expect(norm.archiveFolder).toBe(DEFAULT_SETTINGS.archiveFolder);
	});

	it('builds attributed /pro/go URLs without hardcoded GitHub Sponsors URLs', () => {
		const url = proGoUrl('settings');
		expect(url).toBe(`https://notemods.com/pro/go?p=${PLUGIN_ID}&s=settings`);
		expect(url).not.toContain('github.com/sponsors');
		expect(SPONSORS.sponsorLogin).toBe('theluckystrike');
		expect(PRO_UI.priceText).toContain('$15');
	});

	it('defines 4 interactive What Pro adds demos', () => {
		expect(WHAT_PRO_FEATURES).toHaveLength(4);
		expect(WHAT_PRO_FEATURES.map((f) => f.id)).toEqual([
			'batch-archive-undo',
			'local-contradictions',
			'bases-health-dashboard',
			'decay-score-reports',
		]);
	});
});
