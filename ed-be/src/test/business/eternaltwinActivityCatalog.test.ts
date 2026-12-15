import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildActivityCatalog, toActivityText } from '../../business/eternaltwinActivityCatalog.js';

const catalog = buildActivityCatalog(new URL('https://dinorpg.test/'));

/** Eternaltwin refuses the whole catalog if one of its rules is broken: https://eternaltwin.org/docs/app/etwin-activity */
describe('the catalog sent to Eternaltwin', () => {
	it('has valid and distinct stats and goals', () => {
		expect(catalog.stats.length).toBeLessThanOrEqual(500);
		expect(new Set(catalog.stats.map(stat => stat.key)).size).toBe(catalog.stats.length);
		for (const stat of catalog.stats) {
			expect(stat.key).toMatch(/^[a-z0-9_.-]{1,50}$/i);
			expect(stat.rarity).toBeLessThanOrEqual(8);
			const scores = stat.goals.map(goal => goal.score);
			expect(new Set(scores).size, stat.key).toBe(scores.length);
			for (const goal of stat.goals) {
				expect(Number.isInteger(goal.score) && goal.score >= 1, stat.key).toBe(true);
				expect(Number.isInteger(goal.points) && goal.points >= 0 && goal.points <= 10_000, stat.key).toBe(true);
			}
		}
	});

	it('has no empty or too long text', () => {
		const check = (text: Record<string, string> | undefined, max: number) => {
			if (text === undefined) return;
			expect(Object.keys(text).length).toBeGreaterThan(0);
			for (const value of Object.values(text)) {
				expect(value.trim()).not.toBe('');
				expect(value.length, value).toBeLessThanOrEqual(max);
			}
		};
		for (const stat of catalog.stats) {
			check(stat.name, 100);
			check(stat.description, 500);
			for (const goal of stat.goals) {
				check(goal.title, 100);
				check(goal.description, 500);
			}
		}
	});

	it('only names the icons that exist', () => {
		const icons = catalog.stats.flatMap(stat => stat.icon ?? []);
		expect(icons.length).toBeGreaterThan(40);
		for (const icon of icons) {
			const name = icon.replace('https://dinorpg.test/achievements/', '');
			const file = new URL(`../../../../ed-ui/src/assets/achievements/${name}`, import.meta.url);
			expect(existsSync(fileURLToPath(file)), icon).toBe(true);
		}
	});

	it('leaves out the missing translations', () => {
		expect(toActivityText({ en: 'Pearl', fr: 'Perle', de: '', es: ' ' })).toEqual({
			'en-US': 'Pearl',
			'fr-FR': 'Perle'
		});
		expect(toActivityText({ de: '' })).toBeUndefined();
		expect(toActivityText(undefined)).toBeUndefined();
	});
});
