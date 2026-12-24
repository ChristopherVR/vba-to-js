// Patterns as VBA matches them, by the support module's own matcher and by VBScript.RegExp, against
// the JavaScript engine that runs the tests.
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { shapeOf } from './substitutes/regexp-syntax';
import { runVba } from './test-support/execute';

/** Pattern, flags and text. */
type Case = readonly [pattern: string, flags: string, text: string];

/** What VBScript.RegExp does otherwise or cannot do. */
const OWN: readonly Case[] = [
	['\\p{Lu}\\p{Ll}+', 'u', 'abc \u00c9t\u00e9'],
	['\\P{L}+', 'u', 'abc123'],
	['[^\\p{L}]+', 'u', 'abc 12 d'],
	['[\\p{N}_]+', 'gu', 'x1_2y3'],
	['^.$', 'u', '\ud83d\ude00'],
	['\\u{1F600}+', 'u', 'a\ud83d\ude00\ud83d\ude00b'],
	['[\\u{1F600}-\\u{1F64F}]', 'gu', 'a\ud83d\ude01b\ud83d\ude02'],
	['\\ud83d', 'u', '\ud83d\ude00'],
	['(?<=(\\d+)(\\d+))$', '', '1053'],
	['(?<!a)b', 'g', 'ab b cb'],
	['(?<=\\$)\\d+(?!\\d*%)', 'g', '$12 $34% $5'],
	['\\u017f', 'iu', 's'],
	['[k]', 'iu', '\u212a'],
	['[[a-z]--[aeiou]]+', 'gv', 'aeixyz'],
	['[\\w&&[^\\d_]]+', 'v', '12_ab3'],
	['(?i:ab)c', '', 'xABc'],
	['(?s:.)\\n.', '', 'a\n\nb'],
	['(z)((a+)?(b+)?(c))*', '', 'zaacbbbcac'],
	['(?:(a)|(b))*', '', 'ab'],
	['(?:a*?)*?b', '', 'aab'],
	['(a*)*', '', 'b'],
	['(.*?)a(?!(a+)b\\2c)\\2(.*)', '', 'baaabaac'],
	['\\2(a)(b)', '', 'ab'],
	['a', 'gy', 'aaba'],
];

const VBSCRIPT: readonly Case[] = [
	['a.c', 'g', 'abc a\rc a\u2028c'],
	['\\s+', 'g', 'a\u00a0b \ufeffc'],
	['\\S+', 'g', 'a\u00a0b'],
	['[^\\s]+', 'g', 'a\u2003b'],
	['^\\w+$', 'gm', 'ab\ncd'],
	['a.b', 's', 'a\nb'],
	['(?<y>\\d+)-(?<m>\\d+)', '', 'on 2026-12'],
	['(["\']).*?\\1', 'g', '"a" \'b\''],
	['[^]', 'g', 'a\n'],
	['[]', '', 'a'],
	['(a|ab)(c|bcd)(d*)', '', 'abcd'],
	['x*', 'g', 'axb'],
	['(?=(a+))a*b\\1', '', 'baaabac'],
];

const show = (value: string): string =>
	JSON.stringify(value).replace(
		/[^ -~]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
	);

function expected([pattern, flags, text]: Case): string {
	const m = new RegExp(pattern, flags).exec(text);
	const parts = m ? [m.index, ...m.map((p) => p ?? '-')].join('/') : 'none';
	return JSON.stringify(`${parts} ${text.replace(new RegExp(pattern, flags), '<$&>')}`);
}

async function inVba(cases: readonly Case[]): Promise<readonly [string, readonly string[]]> {
	const lines = cases.map(([pattern, flags, text]) => {
		const r = `/${pattern}/${flags}`;
		return `\tshow(${r}.exec(${show(text)}), ${show(text)}.replace(${r}, '<$&>'));`;
	});
	const source = `function show(m: RegExpExecArray | null, replaced: string): void {
	let out = 'none';
	if (m) {
		out = String(m.index);
		for (let i = 0; i < m.length; i++) out += '/' + (m[i] ?? '-');
	}
	console.log(JSON.stringify(out + ' ' + replaced));
}
export function main(): void {
${lines.join('\n')}
}
`;
	const { modules, diagnostics } = reverseModules([{ fileName: 'Cases.ts', source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const { lines: printed, error } = await runVba(modules, 'Cases.main');
	expect(error).toBeNull();
	return [modules.map((m) => m.code).join('\n'), printed];
}

describe('regular expressions', () => {
	it('match by the support module as JavaScript does', async () => {
		const [code, printed] = await inVba(OWN);
		expect(code).not.toContain('CreateObject("VBScript.RegExp")');
		expect(printed).toEqual(OWN.map(expected));
	});

	it('match by VBScript.RegExp as JavaScript does', async () => {
		const [code, printed] = await inVba(VBSCRIPT);
		expect(code).toContain('CreateObject("VBScript.RegExp")');
		expect(code).not.toContain('PatternRun');
		expect(printed).toEqual(VBSCRIPT.map(expected));
	});

	it.each(OWN.filter(([, flags]) => !/[uvy]/.test(flags)))(
		'/%s/%s is beyond VBScript.RegExp',
		(p) => expect(shapeOf(p).beyond).not.toBeNull(),
	);

	it.each(VBSCRIPT)('/%s/%s is not', (p) => expect(shapeOf(p).beyond).toBeNull());

	it('names the groups and tells which may have no part in a match', () => {
		expect(shapeOf('(?<a>x)(y)?(?:(z)|w)')).toEqual({
			groups: ['a', null, null],
			loose: [2, 3],
			beyond: null,
		});
	});
});
