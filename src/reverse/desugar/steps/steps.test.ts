// Which generators are written as a list and which as a class that steps, what is refused, and a
// generator used from another file. The programs of __substitutes__ hold what each one prints.
import { describe, expect, it } from 'vitest';
import { reverseModules, type ReverseResult } from '../../index';
import { runVba } from '../../test-support/execute';

const reverse = (...sources: string[]): ReverseResult =>
	reverseModules(sources.map((source, i) => ({ fileName: `M${i + 1}.ts`, source })));
const errors = (r: ReverseResult): string[] =>
	r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message);
const names = (r: ReverseResult): string[] => r.modules.map((m) => m.name);

const COUNT =
	'export function* count(): Generator<number> { let i = 0; while (true) yield i++; }\n';

describe('generators', () => {
	it('keeps one that ends and does nothing else as a function that gives an array', () => {
		const r = reverse(
			'export function* few(): Generator<number> { yield 1; yield 2; }\nexport function main(): void { for (const x of few()) console.log(x); }',
		);
		expect(errors(r)).toEqual([]);
		expect(names(r)).not.toContain('FewSteps');
	});

	it('writes one that may never end as a class', () => {
		const r = reverse(COUNT);
		expect(errors(r)).toEqual([]);
		expect(names(r)).toContain('CountSteps');
	});

	it('steps through a generator and an iterable class of another file', async () => {
		const r = reverse(
			`${COUNT}export class Bag { private xs = [1, 5]; *[Symbol.iterator](): Generator<number> { while (true) yield* this.xs; } }`,
			`import { count as c, Bag } from './M1';
			export function main(): void {
				for (const x of c()) { if (x > 1) break; console.log(x); }
				const [a, b] = new Bag();
				console.log(a, b);
				for (const x of new Bag()) { console.log(x); break; }
			}`,
		);
		expect(errors(r)).toEqual([]);
		// A class is a module of its own: Office does not compile `New M1.Bag`.
		expect(r.modules.map((m) => m.code).join('\n')).not.toContain('M1.Bag');
		expect(await runVba(r.modules, 'M2.main')).toEqual({
			lines: ['0', '1', '1 5', '1'],
			error: null,
		});
	});

	const refused: [string, string, RegExp][] = [
		['arguments', 'export function* g() { while (true) yield arguments.length; }', /^arguments/],
		[
			'a helper method of an iterator',
			`${COUNT}export function f(): void { console.log(count().take(3).toArray()); }`,
			/^take of an iterator/,
		],
		[
			'a function that keeps a changing variable of a loop',
			'export function* g(): Generator<() => number> { while (true) { let k = 1; yield () => k++; } }',
			/^A function in a loop of a generator/,
		],
		[
			'an array both sides change where it cannot be shared',
			'function* g(q: number[]): Generator<number> { while (q.length) yield q.shift()!; }\nexport function f(o: { q: number[] }): void { for (const x of g(o.q)) o.q.push(x); }',
			/^An array that a generator and its caller/,
		],
	];
	it.each(refused)('refuses %s', (_, source, reason) => {
		const found = errors(reverse(source));
		expect(found.length).toBeGreaterThan(0);
		expect(found.some((m) => reason.test(m))).toBe(true);
		for (const m of found) expect(m).toMatch(/: \S/);
	});
});
