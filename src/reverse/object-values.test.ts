// Objects that count as a number (`valueOf`), what `reduce` over objects gives, and the characters of
// a text with an emoji in it.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function printed(source: string): Promise<unknown> {
	const { modules, diagnostics } = reverseModules([{ fileName: 'app.ts', source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	return runVba(modules, 'app.run');
}

it('takes the valueOf of an object in arithmetic and comparisons', async () => {
	expect(
		await printed(`
class Money {
	static readonly ZERO = new Money(0);
	constructor(readonly cents: number) {}
	plus(o: Money): Money { return new Money(this.cents + o.cents); }
	split(n: number): number[] { return Array.from({ length: n }, () => this.cents / n); }
	valueOf(): number { return this.cents; }
	toString(): string { return this.cents + 'c'; }
}
export function run(): void {
	const total = [1, 2, 3].map((n) => new Money(n)).reduce((a, b) => a.plus(b), Money.ZERO);
	const five = new Money(5);
	console.log(total > five, total - five, +total, -total, total + 1, total * 2, 'x' + total, String(total), total === total);
	console.log(total.split(2));
}
`),
	).toEqual({ lines: ['true 1 6 -6 7 12 x6 6c true', '[ 3, 3 ]'], error: null });
});

it('keeps an emoji whole where a text gives its characters', async () => {
	expect(
		await printed(`
export function run(): void {
	const s = 'a😀b';
	console.log([...s].length, s.length, Array.from(s).join('|'), new Set(s).size, s.split('').length);
	let out = '';
	for (const c of s) out += c + '.';
	console.log(out, [...''].length);
	const key = Symbol('id');
	console.log({ [key]: 1, z: 2 }, [key]);
}
`),
	).toEqual({
		lines: ['3 4 a|😀|b 3 4', 'a.😀.b. 0', '{ Symbol(id): 1, z: 2 } [ Symbol(id) ]'],
		error: null,
	});
});
