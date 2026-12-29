import { removeIcons } from './string.js';

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' };

/**
 * The text of a news, written in Markdown and HTML, as plain text for the sites that show neither: the paragraphs and
 * the lists stay, the formatting, the icons and the pictures go.
 */
export function toPlainNewsText(source: string): string {
	const text = source
		.replace(/\r\n?/g, '\n')
		// HTML
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '')
		.replace(/<li\b[^>]*>\s*/gi, '\n- ')
		.replace(/<br\s*\/?>\n?|&&/gi, '\n')
		.replace(/<\/(?:p|div|h[1-6]|ul|ol|table|blockquote)>/gi, '\n\n')
		.replace(/<\/?[a-z][^>]*>/gi, '')
		// Markdown
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
		.replace(/^[ \t]*#{1,6}[ \t]+(.*?)[ \t]*#*$/gm, '$1\n')
		.replace(/^[ \t]*>[ \t]?/gm, '')
		.replace(/^([ \t]*)[*+-][ \t]+/gm, '$1- ')
		.replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, '$2')
		.replace(/(^|[^\p{L}\p{N}*_])([*_])(?=\S)([^\n]+?)\2(?![\p{L}\p{N}])/gmu, '$1$3')
		.replace(/`+([^`\n]+)`+/g, '$1')
		// After the tags: what was escaped is a text
		.replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (_, name: string) => ENTITIES[name]);
	return removeIcons(text)
		.replace(/[ \t]+$/gm, '')
		.replace(/\n{3,}/g, '\n\n');
}

/** At most `maxLength` characters, the ellipsis included. */
export function truncate(text: string, maxLength: number): string {
	const characters = [...text];
	return characters.length > maxLength
		? `${characters
				.slice(0, maxLength - 1)
				.join('')
				.trimEnd()}…`
		: text;
}
