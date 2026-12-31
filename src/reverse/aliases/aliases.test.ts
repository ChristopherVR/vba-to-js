import { describe, expect, it } from 'vitest';
import { reverseModules } from '../index';

const HEAD = `function grow(xs: number[], n: number): void { xs.push(n); }
class Box { items: number[] = [1]; }
`;

function write(source: string): { text: string; errors: string[] } {
	const { modules, diagnostics } = reverseModules([{ fileName: 'Main.ts', source: HEAD + source }]);
	return {
		text: modules[0]?.code ?? '',
		errors: diagnostics
			.filter((d) => d.severity === 'error')
			.map((d) => `${d.span.start.line}: ${d.message}`),
	};
}
const inMain = (body: string) => write(`export function main(): void { ${body} }`);

describe('arrays that TypeScript shares', () => {
	it('stores a change back where the array came from', () => {
		const { text, errors } = inMain(
			'const o = { list: [1] }; const xs = o.list; xs.push(2); console.log(o.list.length);',
		);
		expect(errors).toEqual([]);
		expect(text).toMatch(/ArrayPush xs, 2\s+o\("list"\) = xs/);
	});

	it('writes nothing more when the other name is not read again', () => {
		const { text, errors } = inMain(
			'const o = { list: [1] }; const xs = o.list; xs.push(2); console.log(xs.length);',
		);
		expect(errors).toEqual([]);
		expect(text).not.toContain('o("list") = xs');
	});

	it('stores back what a function changed, and passes a variable as it is', () => {
		const { text, errors } = inMain(
			'const b = new Box(); grow(b.items, 2); const xs = [1]; grow(xs, 3); console.log(b.items.length, xs.length);',
		);
		expect(errors).toEqual([]);
		expect(text).toMatch(/(items\w*) = b\.items\s+grow \1, 2\s+b\.items = \1/);
		expect(text).toContain('grow xs, 3');
	});

	it('keeps the list a loop fills and stores itself', () => {
		const { text, errors } = inMain(
			`const by: Record<string, number[]> = {};
			for (const w of ['a', 'b', 'a']) { const list = by[w] ?? []; list.push(1); by[w] = list; }
			console.log(by['a']!.length);`,
		);
		expect(errors).toEqual([]);
		expect(text.match(/by\(w\) = /g)).toHaveLength(1);
	});

	it('shares an array where no statement can show the other name the change', () => {
		const { text, errors } = inMain(
			'const a = [1]; const b = [2]; const n = Math.random(); const c = n > 0.5 ? a : b; c.push(3); console.log(a.length, b.length);',
		);
		expect(errors).toEqual([]);
		expect(text).toMatch(/Dim c As SharedList/);
	});

	it('shares an array that two module variables have', () => {
		const { text, errors } = write(`const shared: number[] = [];
const store = { xs: shared };
export function add(): void { store.xs.push(1); }
export function count(): number { return shared.length; }`);
		expect(errors).toEqual([]);
		expect(text).toMatch(/sharedValue As SharedList/);
	});

	it('reports a change of the array of a rest parameter that something else holds', () => {
		const { errors } = write(`export function f(...xs: number[]): number {
const rows = [[0]]; rows.push(xs); const c = xs.length > 1 ? xs : rows[0]!; c.push(1); return rows[1]!.length + xs.length; }`);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/^4: This changes an array that .* holds too/);
	});

	it('does not store an array in a place that has none on one path', () => {
		const { text, errors } = inMain(`const a = [1]; const by: Record<string, number[]> = {};
			if (a.length > 2) by['q'] = a;
			a.push(3); console.log(by, a);`);
		expect(errors).toEqual([]);
		expect(text.match(/by\("q"\) = /g)).toHaveLength(1);
		expect(text).toMatch(/Then\s+Set by\("q"\) = a\s+End If/);
	});
});

describe('rows of a list', () => {
	const ROWS = `const rows = [[1, 2], [3]];`;

	it('changes a row twice in one turn of a loop', () => {
		const { text, errors } = inMain(
			`${ROWS} for (const r of rows) { r.push(1); r.push(2); } console.log(rows.join());`,
		);
		expect(errors).toEqual([]);
		expect(text.match(/rows\(\w+\) = r\b/g)).toHaveLength(2);
	});

	it('does not take one row that a callback made for another', () => {
		const { text, errors } = write(`function copies(rows: number[][]): number[][] {
	const made = rows.map((r) => [...r]); if (made[0]) made[0]!.push(9); return made; }
export function main(): void { const o = { rows: [[1], [2]] }; o.rows = copies(o.rows);
	grow(o.rows[1]!, 5); console.log(o.rows.join()); }`);
		expect(errors).toEqual([]);
		expect(text.match(/JsonStore/g)).toHaveLength(1);
	});

	it('stores back a list before the item of it that the same call changed', () => {
		const { text, errors } =
			write(`function both(xs: number[], rows: number[][]): void { xs.push(1); rows[0]!.push(2); }
class Table { rows: number[][] = [[1], [2]]; }
export function main(): void { const t = new Table(); both(t.rows[1]!, t.rows); console.log(t.rows.join()); }`);
		expect(errors).toEqual([]);
		const main = text.slice(text.indexOf('Sub main'));
		expect(main.indexOf('t.rows = ')).toBeLessThan(main.indexOf('JsonStore'));
	});

	it('knows that rows which change places are each in the list once', () => {
		const SWAPS = [
			'[rows[0], rows[1]] = [rows[1]!, rows[0]!];',
			'const t = rows[0]!; rows[0] = rows[1]!; rows[1] = t;',
		];
		for (const swap of SWAPS) {
			const after = 'for (const r of rows) r.push(1); console.log(rows.join());';
			expect(inMain(`${ROWS} ${swap} ${after}`).errors).toEqual([]);
		}
	});

	it('shares a row whose place in the list is no longer known', () => {
		const { text, errors } = inMain(`const b = [3]; ${ROWS} rows[1] = b;
			for (let i = 0, j = rows.length - 1; i < j; i++, j--) [rows[i], rows[j]] = [rows[j]!, rows[i]!];
			b.push(6); console.log(rows.join());`);
		expect(errors).toEqual([]);
		expect(text).toMatch(/Dim b As SharedList/);
	});
});

describe('objects across files', () => {
	it('knows the parts of what another file exports', () => {
		const { modules, diagnostics } = reverseModules([
			{
				fileName: 'People.ts',
				source: `export interface Person { name: string; home: { city: string } }
export const people: Person[] = [];
export function person(name: string) { return { name, home: { city: 'x' } }; }`,
			},
			{
				fileName: 'Main.ts',
				source: `import { people, person } from './People';
export function main(): void { people.push(person('a')); people[0]!.home.city = 'b'; console.log(person('c').home.city); }`,
			},
		]);
		expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
		const text = modules.find((m) => m.name === 'Main')?.code ?? '';
		expect(text).toContain('("home")("city") = "b"');
		expect(text).toContain('person("c")("home")("city")');
	});
});
