import { describe, expect, it } from 'vitest';
import { withShortLines } from './long-lines';

const words = (n: number): string => Array.from({ length: n }, (_, i) => `part ${i}`).join(' ');
const lines = (code: string): string[] => withShortLines(code).code.split('\n');
/** The statement that VBA reads, with texts that `&` joins as one. */
const joined = (code: string): string =>
	lines(code)
		.join('\n')
		.replace(/ _\n\s*/g, ' ')
		.replace(/(?<!")" & "(?!")/g, '');

describe('withShortLines', () => {
	it('leaves a line that VBA takes', () => {
		const line = `\tx = "${'a'.repeat(1000)}"`;
		expect(withShortLines(line)).toEqual({ code: line, tooLong: 0 });
	});

	it('breaks a list behind its commas', () => {
		const line = `\tv = Array(${Array.from({ length: 400 }, (_, i) => i).join(', ')})`;
		expect(joined(line)).toBe(line);
		expect(lines(line).length).toBe(3);
		expect(lines(line).every((l) => l.length < 1000)).toBe(true);
	});

	it('breaks a text in two, never inside a doubled quote', () => {
		for (let pad = 0; pad < 4; pad++) {
			const line = `\ts = "${'x'.repeat(pad)}${'""'.repeat(900)}"`;
			const texts = lines(line).map((l) => /"((?:[^"]|"")*)"(?: _)?$/.exec(l)?.[1]);
			expect(texts.join('')).toBe(`${'x'.repeat(pad)}${'""'.repeat(900)}`);
			expect(lines(line).every((l) => l.length < 1000)).toBe(true);
		}
	});

	it('puts a text that is an operand of something else in parentheses', () => {
		expect(lines(`\tb = "${words(150)}" = s`)[0]).toMatch(/^\tb = \("part 0 .*" _$/);
		expect(lines(`\tb = "${words(150)}" = s`)[1]).toMatch(/^\t\t& ".*"\) = s$/);
	});

	it('puts a remark on lines of its own', () => {
		const out = lines(`\tx = 1 '${words(300)}`);
		expect(out.at(-1)).toBe('\tx = 1');
		expect(out.slice(0, -1).every((l) => /^\t'/.test(l) && l.length < 1000)).toBe(true);
	});

	it('does not take a quote in a text for a remark', () => {
		const line = `\ts = "it's ${words(200)}" & t`;
		expect(joined(line)).toBe(line);
	});

	it('tells of a statement of more than 25 lines', () => {
		expect(withShortLines(`\ts = "${'x'.repeat(30_000)}"`).tooLong).toBe(1);
	});

	it('keeps the line ends', () => {
		expect(withShortLines(`a\r\n\ts = "${words(150)}"\r\nb`).code.split('\r\n').length).toBe(4);
	});
});
