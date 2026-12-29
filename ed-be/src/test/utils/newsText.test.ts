import { describe, expect, it } from 'vitest';
import { toPlainNewsText, truncate } from '../../utils/newsText.js';

describe('toPlainNewsText', () => {
	it('keeps the paragraphs and the lists without the Markdown', () => {
		const source =
			'# Saison 4\r\n\r\nLe **grand** retour de l’_île_ :fire: !\n\n---\n* un [tournoi](https://a.test)\n* 12 quêtes\n\n![x](y.png)\n> À bientôt';
		expect(toPlainNewsText(source)).toBe(
			'Saison 4\n\nLe grand retour de l’île !\n\n- un tournoi\n- 12 quêtes\n\nÀ bientôt'
		);
	});

	it('removes the HTML', () => {
		const source =
			'<div style="color:red"><h2>Titre</h2><p>Un &amp; deux<br>trois</p><ul><li>a</li><li>b</li></ul></div><img src="a.png">';
		expect(toPlainNewsText(source)).toBe('Titre\n\nUn & deux\ntrois\n\n- a\n- b');
	});

	it('leaves what only looks like formatting', () => {
		expect(toPlainNewsText('2 * 3 * 4, snake_case_name, 1 < 2')).toBe('2 * 3 * 4, snake_case_name, 1 < 2');
	});
});

describe('truncate', () => {
	it('counts the characters, not the UTF-16 units', () => {
		expect(truncate('🦖🦖🦖', 3)).toBe('🦖🦖🦖');
		expect(truncate('🦖🦖🦖🦖', 3)).toBe('🦖🦖…');
	});
});
