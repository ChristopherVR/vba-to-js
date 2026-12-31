// The parts of JavaScript's library that everyday code uses: each line prints in VBA what it prints
// in JavaScript.
import { stripTypeScriptTypes } from 'node:module';
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const DATA = `const xs: number[] = [3, 1, 2];
const m = new Map<string, number>([['k', 1], ['l', 2]]);
`;

const GROUPS: Readonly<Record<string, readonly string[]>> = {
	'arrays that are copied, not changed': [
		'xs.toSorted((a, b) => a - b).join()',
		'xs.toReversed().join()',
		'xs.with(0, 9).join()',
		'xs.toSpliced(1, 1, 7, 8).join()',
		'xs.join()',
	],
	'arrays of arrays': [
		'[[1, 2], [3]].flat().join()',
		'[1, [2, [3, [4]]]].flat(2).length',
		'xs.flatMap((x) => [x, x * 10]).join()',
	],
	'searches and folds from the end': [
		'xs.findLast((x) => x < 3)',
		'xs.findLastIndex((x) => x < 3)',
		'xs.reduceRight((a, b) => a * 2 + b, 0)',
	],
	'keys, values and entries': [
		'[...xs.keys()].join()',
		'[...xs.entries()].map(([i, v]) => i + ":" + v).join()',
		'Array.from(m.keys()).join()',
		'new Array(3).fill(1).join()',
	],
	'numbers and text': [
		'Number.parseFloat("1.5")',
		'Number("12.5") + Number("")',
		'isNaN(Number("abc"))',
		'(12.34).toPrecision(3)',
		'(1234).toExponential(2)',
		'encodeURIComponent("é/ &") + decodeURIComponent("%C3%A9")',
		'-1 >>> 28',
	],
};

const javascript = (lines: readonly string[]): string[] => {
	const body = `${DATA}return [${lines.join(',\n')}].map(String);`;
	const code = stripTypeScriptTypes(`function probe() {${body}}`);
	return new Function(`${code}\nreturn probe();`)() as string[];
};

for (const [name, lines] of Object.entries(GROUPS))
	it(`prints what JavaScript prints for ${name}`, async () => {
		const calls = lines.map((l) => `\tconsole.log(String(${l}));`).join('\n');
		const source = `${DATA}export function run(): void {\n${calls}\n}\n`;
		const { modules, diagnostics } = reverseModules([{ fileName: 'main.ts', source }]);
		expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		expect(await runVba(modules, 'main.run')).toEqual({ lines: javascript(lines), error: null });
	});

it('gives a function value more arguments than it takes', async () => {
	const source = `type Handler = (a: number, b: number, c: number, d: number, e: number) => void;
export function run(): void {
	const all: Handler[] = [(a) => console.log('h', a), (a, b) => console.log(a + b)];
	for (const f of all) f(1, 2, 3, 4, 5);
}
`;
	const { modules } = reverseModules([{ fileName: 'main.ts', source }]);
	expect(await runVba(modules, 'main.run')).toEqual({ lines: ['h 1', '3'], error: null });
});

it('keeps the fraction of a number whose first value is whole', async () => {
	const source = `let low = -1;
export function run(): void {
	let best = -1;
	for (const x of [2.5]) if (x > best) best = x;
	low = 1.25;
	console.log(best, low);
}
`;
	const { modules } = reverseModules([{ fileName: 'main.ts', source }]);
	expect(await runVba(modules, 'main.run')).toEqual({ lines: ['2.5 1.25'], error: null });
});

it('joins text to a value whose type is not known', async () => {
	const source = `export function run(): void {
	const a: any = JSON.parse('"1"');
	console.log(a + 1, 1 + a, JSON.parse('2') + 1);
}
`;
	const { modules } = reverseModules([{ fileName: 'main.ts', source }]);
	expect(await runVba(modules, 'main.run')).toEqual({ lines: ['11 11 3'], error: null });
});

it('adds with a plain + where the items of a Record or a Map are numbers', async () => {
	const source = `export function run(): void {
	const counts: Record<string, number> = {};
	const ages = new Map<string, number>();
	for (const w of ['a', 'b', 'a']) {
		counts[w] = (counts[w] ?? 0) + 1;
		ages.set(w, (ages.get(w) ?? 0) + 2);
	}
	console.log(counts['a'], ages.get('a')! + 1);
}
`;
	const { modules } = reverseModules([{ fileName: 'main.ts', source }]);
	expect(modules.find((m) => m.name === 'main')?.code).not.toContain('.Add(');
	expect(await runVba(modules, 'main.run')).toEqual({ lines: ['2 5'], error: null });
});
