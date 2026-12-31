// `import * as lib from './lib'`: what a module exports is written by its own name, through re-exports as
// well, and a parameter or a local that has the module's name is not the module.
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const SAME_NAMES = [
	{
		fileName: 'geo.ts',
		source: `export const UNIT = 'cm';
export let count = 0;
export enum Kind { Round = 1, Flat }
export interface Sized { area(): number; name: string }
export class Circle implements Sized {
	name = 'circle';
	constructor(readonly r: number) { count++; }
	area(): number { return this.r * this.r * 3; }
	static unit(): Circle { return new Circle(1); }
}
export function area(s: Sized): number { return s.area(); }
export function bump(): number { count += 10; return count; }
export function label(s: Sized, unit = UNIT): string { return \`\${s.name}:\${s.area()}\${unit}\`; }
export const twice = (n: number): number => n * 2;
export function sum(...ns: number[]): number { return ns.reduce((a, b) => a + b, 0); }
`,
	},
	{
		fileName: 'money.ts',
		source: `export const UNIT = 'EUR';
export let count = 5;
export function area(n: number): string { return \`area \${n}\`; }
export function label(n: number): string { return n.toFixed(2) + UNIT; }
export default function format(n: number): string { return '<' + n + '>'; }
`,
	},
	{
		fileName: 'all.ts',
		source: `export * from './geo';
export { area as moneyArea, label as moneyLabel } from './money';
export { default as format } from './money';
`,
	},
	{
		fileName: 'app.ts',
		source: `import * as geo from './geo';
import * as money from './money';
import * as all from './all.js';
import { bump, Circle as Ring } from './geo';
function shadow(geo: { area: number }): number { return geo.area + 1; }
function local(): string { const money = { UNIT: 'x', count: 1 }; money.count++; return money.UNIT + money.count; }
export function run(): void {
	const c = new geo.Circle(2);
	console.log(geo.area(c), money.area(3), all.moneyArea(4));
	console.log(geo.UNIT + money.UNIT, geo.count + ' ' + bump() + ' ' + geo.count, money.count);
	console.log(geo.label(c), geo.label(c, 'm'), money.label(1.5), all.moneyLabel(2));
	console.log([1, 2, 3].map(geo.twice).join(), [1, 2].map((n) => geo.twice(n)).join(), geo.sum(...[1, 2, 3], 4));
	const k: geo.Kind = geo.Kind.Flat; const s: geo.Sized = geo.Circle.unit();
	console.log(k, geo.Kind[k], s.area(), c instanceof geo.Circle, new Ring(3).area());
	console.log(shadow({ area: 4 }), local(), all.format(7), money.default(8));
	const area = 5; const count = geo.count; console.log(area + geo.area(s), count);
	const f = geo.twice; console.log(f(4), all.sum(1, 2), new all.Circle(1).name, all.UNIT);
	const o = { area: geo.area(c), UNIT: geo.UNIT, twice: geo.twice(1) }; console.log(o.area + o.UNIT + o.twice);
	const list: geo.Circle[] = [c, geo.Circle.unit()]; console.log(list.map(geo.area).join('|'), typeof geo.area);
}
`,
	},
];

const PASSED_ON = [
	SAME_NAMES[0] as (typeof SAME_NAMES)[number],
	{
		fileName: 'all.ts',
		source: `export * as shapes from './geo';
import { sum, twice } from './geo';
export { sum as total, twice };
export const own = 3;
`,
	},
	{
		fileName: 'app.ts',
		source: `import * as all from './all';
import type * as T from './geo';
import * as geo from './geo';
function pick(kind: T.Kind): T.Sized { switch (kind) { case geo.Kind.Round: return new geo.Circle(2); default: return all.shapes.Circle.unit(); } }
class Ring extends geo.Circle implements T.Sized { constructor() { super(5); this.name = 'ring'; } area(): number { return super.area() - 3; } }
const table: Record<string, (n: number) => number> = { twice: geo.twice, three: (n) => geo.sum(n, n, n) };
export function run(): void {
	console.log(all.total(1, 2), all.twice(4), all.own, all.shapes.UNIT);
	console.log(pick(geo.Kind.Round).area(), pick(geo.Kind.Flat).area(), geo.label(new Ring()));
	console.log(Object.keys(table).map((k) => table[k]!(2)).join());
	for (const geo of [{ area: 1 }, { area: 2 }]) console.log(geo.area);
	console.log(geo.area(new Ring()));
	try { throw new Error('x'); } catch (geo) { console.log((geo as Error).message); }
	{ const geo = { UNIT: 'inner' }; console.log(geo.UNIT); }
	console.log(geo.UNIT, [3, 4].map((geo) => geo * 2).join());
}
`,
	},
];

async function printed(files: readonly { fileName: string; source: string }[]): Promise<string[]> {
	const { modules, diagnostics } = reverseModules(files);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const { lines, error } = await runVba(modules, 'app.run');
	expect(error).toBeNull();
	return [...lines];
}

describe('imports of a whole module', () => {
	it('knows two modules that export the same names, and one that exports both', async () => {
		expect(await printed(SAME_NAMES)).toEqual([
			'12 area 3 area 4',
			'cmEUR 1 11 11 5',
			'circle:12cm circle:12m 1.50EUR 2.00EUR',
			'2,4,6 2,4 10',
			'2 Flat 3 true 27',
			'5 x2 <7> <8>',
			'8 13',
			'8 3 circle cm',
			'12cm2',
			'12|3 function',
		]);
	});

	it('follows a module that another one exports, and leaves locals of its name', async () => {
		expect(await printed(PASSED_ON)).toEqual([
			'3 8 3 cm',
			'12 3 ring:72cm',
			'4,6',
			'1',
			'2',
			'72',
			'x',
			'inner',
			'cm 6,8',
		]);
	});
});
