// Code colours after the classic VBA editor: keywords blue, comments green, everything else in
// the text colour. Strings get one quiet extra colour so TypeScript stays readable. The same two
// themes colour every language on the site, so VBA and the TypeScript that hosts it look alike.
import type { ThemeRegistration } from 'shiki';

const KEYWORDS = [
	'keyword',
	'storage',
	'storage.type',
	'storage.modifier',
	'constant.language',
	'support.type.vb.asp',
	'variable.language',
];
const COMMENTS = ['comment', 'punctuation.definition.comment'];
const STRINGS = ['string', 'punctuation.definition.string'];
// Operators and builtins are black in the VBA editor; only words that are keywords turn blue.
const PLAIN = [
	'keyword.operator',
	'support.function',
	'support.class',
	'entity.name.function',
	'variable',
	'punctuation',
	'meta.brace',
];

function vbeTheme(
	name: string,
	type: 'light' | 'dark',
	c: { bg: string; fg: string; keyword: string; comment: string; string: string; number: string },
): ThemeRegistration {
	return {
		name,
		type,
		colors: { 'editor.background': c.bg, 'editor.foreground': c.fg },
		tokenColors: [
			{ settings: { foreground: c.fg } },
			{ scope: PLAIN, settings: { foreground: c.fg } },
			{ scope: KEYWORDS, settings: { foreground: c.keyword } },
			// `typeof`, `new`, `in` and `as` are written as words: colour them like keywords.
			{
				scope: ['keyword.operator.expression', 'keyword.operator.new'],
				settings: { foreground: c.keyword },
			},
			{ scope: STRINGS, settings: { foreground: c.string } },
			{ scope: ['constant.numeric'], settings: { foreground: c.number } },
			{ scope: COMMENTS, settings: { foreground: c.comment } },
		],
	};
}

export const vbeLight = vbeTheme('vbe-light', 'light', {
	bg: '#ffffff',
	fg: '#1b2333',
	keyword: '#00007f',
	comment: '#007a00',
	string: '#7c3a12',
	number: '#1b2333',
});

export const vbeDark = vbeTheme('vbe-dark', 'dark', {
	bg: '#1a1f29',
	fg: '#dfe4ee',
	keyword: '#8fb0ff',
	comment: '#73c27e',
	string: '#e0b48a',
	number: '#dfe4ee',
});
