import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const written = (source: string, fileName = 'Names.ts'): string =>
	reverseModules([{ fileName, source }])
		.modules.map((m) => m.code)
		.join('\n');

describe('names the VBA library has too', () => {
	it('names the library where a function of the program hides it, and only there', () => {
		const code = written(`function join(a: string): string { return a; }
export function main(): void { console.log([1, 2].join(), join('a'), 'abc'.split('b').length); }`);
		expect(code).toContain('VBA.Join(Array(1, 2), ",")');
		expect(code).toContain('join("a")');
		expect(code).not.toContain('VBA.Split');
	});

	it('leaves the library alone in a procedure without the name', () => {
		const code = written(`export function one(): string { const join = 1; return [join].join(); }
export function two(): string { return [1].join(); }`);
		expect(code).toMatch(/one = VBA\.Join\(Array\(join\)/);
		expect(code).toMatch(/two = Join\(Array\(1\)/);
	});

	it('keeps a class of the program as a type', () => {
		const code = written(`class Timer { n = 1; }
export function main(): void { const timer = new Timer(); console.log(timer.n); }`);
		expect(code).toContain('Dim timer As Timer');
		expect(code).toMatch(/New Timer/i);
	});

	it('names an enumeration whose member a local variable hides', () => {
		const code = written(`enum Side { Up = 1 }
export function main(): void { console.log(Side.Up); const up = 2; console.log(up); }`);
		expect(code).toContain('Side.Up');
	});

	it('leaves no mark in code or messages', () => {
		const { modules, diagnostics } = reverseModules([
			{
				fileName: 'Marks.ts',
				source: `class Left { mid = 1; }
export function format(left: Left, ...trim: number[]): unknown { return [left.mid, trim, left?.mid]; }
export const now = format;`,
			},
		]);
		const text = JSON.stringify([modules, diagnostics]);
		expect(text).not.toMatch(/zQ7own/i);
	});

	it('calls the functions of another module by its name, also as values', async () => {
		const { modules } = reverseModules([
			{
				fileName: 'Main.ts',
				source: `import { join, left as start } from './Tools';
import * as lib from './Tools';
export function main(): void {
	console.log([1, 2].join(), join('a', 'b'), start('abc'), lib.join('c'));
	const f = start;
	const g = join;
	console.log(f('qrs'), g('z'), g('z', undefined), ['x'].map(join).join());
}`,
			},
			{
				fileName: 'Tools.ts',
				source: `export function join(a: string, b: unknown = '?'): string { return [a, b].join('~'); }
export function left(s: string): string { return s.slice(0, 1) + s.length; }`,
			},
		]);
		const { lines, error } = await runVba(modules, 'Main.main');
		expect(error).toBeNull();
		expect(lines).toEqual(['1,2 a~b a3 c~?', 'q3 z~? z~? x~0']);
	});
});
