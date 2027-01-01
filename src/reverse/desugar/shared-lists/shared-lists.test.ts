import { describe, expect, it } from 'vitest';
import { reverseModules } from '../../index';

function write(source: string): { names: string[]; text: string; errors: string[] } {
	const { modules, diagnostics } = reverseModules([{ fileName: 'Main.ts', source }]);
	return {
		names: modules.map((m) => m.name),
		text: modules.find((m) => m.name === 'Main')?.code ?? '',
		errors: diagnostics.filter((d) => d.severity === 'error').map((d) => d.message),
	};
}

const BUS = `class Bus {
	private readonly handlers = new Map<string, ((n: number) => void)[]>();
	on(name: string, run: (n: number) => void): () => void {
		const list = this.handlers.get(name) ?? [];
		this.handlers.set(name, list);
		list.push(run);
		return () => { list.splice(list.indexOf(run), 1); };
	}
	count(name: string): number { return this.handlers.get(name)?.length ?? 0; }
}
export function main(): void {
	const bus = new Bus(); const off = bus.on('a', (n) => console.log(n)); off(); console.log(bus.count('a'));
}`;

describe('shared lists', () => {
	it('keeps an array that a kept function changes in an object', () => {
		const { names, errors } = write(BUS);
		expect(errors).toEqual([]);
		expect(names).toContain('SharedList');
	});

	it('leaves arrays alone where storing a change back is enough', () => {
		const { names, text } = write(
			`export function main(): void { const o = { list: [1] }; const xs = o.list; xs.push(2); console.log(o.list.length); }`,
		);
		expect(names).not.toContain('SharedList');
		expect(text).toMatch(/o\("list"\) = xs/);
	});

	it('leaves the arrays of the program that nothing shares as they are', () => {
		const { text } = write(
			BUS.replace(
				'const bus',
				'const plain: number[] = [1]; plain.push(2); console.log(plain); const bus',
			),
		);
		expect(text).toMatch(/Dim plain As Variant/);
	});

	it('follows an array through functions, fields and rows', () => {
		const { text, errors } = write(`interface Row { cells: number[] }
export function pick(rows: Row[], n: number): number[] { return n > 0 ? rows[0]!.cells : rows[1]!.cells; }
export function main(): void {
	const rows: Row[] = [{ cells: [1] }, { cells: [2] }];
	const c = pick(rows, Math.random()); c.push(3); console.log(rows[0]!.cells.length + rows[1]!.cells.length);
}`);
		expect(errors).toEqual([]);
		expect(text).toMatch(/Function pick\(.*\) As SharedList/);
	});

	it('takes another name where the program has a SharedList of its own', () => {
		const { names, errors } = write(
			`class SharedList { n = 1; }\n${BUS.replace('const bus', 'console.log(new SharedList().n); const bus')}`,
		);
		expect(errors).toEqual([]);
		expect(new Set(names).size).toBe(names.length);
	});

	it('shares a list that a method called later adds to, whatever other classes call their fields', () => {
		const { text, errors } =
			write(`class Stack { private a: number[] = []; push(x: number): number { return this.a.push(x); } peek(): number { return this.a[0]!; } }
class Log { constructor(private a: string[]) {} say(s: string): void { this.a.push(s); } }
export function main(): void {
	const out: string[] = []; const log = new Log(out);
	const later: (() => void)[] = []; later.push(() => log.say('x')); later[0]!();
	const s = new Stack(); s.push(1); console.log(out.length, s.peek());
}`);
		expect(errors).toEqual([]);
		expect(text).toMatch(/Dim out As SharedList/);
		expect(text).toMatch(/Dim s As Stack/);
	});
});
