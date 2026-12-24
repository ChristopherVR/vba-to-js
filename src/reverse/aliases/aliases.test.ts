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

	it('reports a change that no statement can show the other name', () => {
		const { errors } = inMain(
			'const a = [1]; const b = [2]; const n = Math.random(); const c = n > 0.5 ? a : b; c.push(3); console.log(a.length, b.length);',
		);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/^3: This changes an array that [ab] holds too/);
	});

	it('reports a change of an array that two module variables have', () => {
		const { errors } = write(`const shared: number[] = [];
const store = { xs: shared };
export function add(): void { store.xs.push(1); }
export function count(): number { return shared.length; }`);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/^5: /);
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
