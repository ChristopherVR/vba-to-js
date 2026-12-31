// Types of hand-written files whose names VBA cannot have as they are, and types reached by another
// name than their own.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const reversed = (files: Record<string, string>) =>
	reverseModules(Object.entries(files).map(([fileName, source]) => ({ fileName, source })));

async function prints(files: Record<string, string>, lines: string[]): Promise<void> {
	const { modules, diagnostics } = reversed(files);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	expect(await runVba(modules, 'main.run')).toEqual({ lines, error: null });
}

const THINGS = `export class Thing {
	static made = 0;
	constructor(readonly id: number) {
		Thing.made++;
	}
}
export interface Shape {
	w: number;
	h: number;
}
export enum Mode {
	Off,
	On,
}
export const area = (s: Shape): number => s.w * s.h;
`;

it('renames types that have the name of a keyword, through a file that exports them again', async () => {
	const files = {
		'event.ts': `export class Event {
	constructor(readonly name: string) {}
}
export interface Property {
	Property: number;
}
`,
		'kinds.ts': `export enum Type {
	A = 'a',
	B = 'b',
}
export class Loop {
	n = 2;
}
`,
		'index.ts': `export { Event, type Property } from './event';
export * from './kinds';
`,
		'main.ts': `import { Event, Type, Loop as L, type Property } from './index';
export function run(): void {
	const e = new Event('z');
	const p: Property = { Property: 3 };
	console.log(e.name, Type.B, new L().n, e instanceof Event, p.Property);
}
`,
	};
	await prints(files, ['z b 2 true 3']);
	const { modules, diagnostics } = reversed(files);
	expect(modules.map((m) => m.name)).toEqual(expect.arrayContaining(['EventClass', 'LoopClass']));
	expect(diagnostics.map((d) => d.message)).toContain(
		'Visual Basic has Event as a word of its own: the type is EventClass',
	);
});

it('keeps apart the types of two files that have one name', async () => {
	await prints(
		{
			'shapes.ts': `export class Item {
	constructor(readonly w: number) {}
	size(): number {
		return this.w;
	}
}
export enum Mode {
	Off,
	On,
}
export interface Info {
	a: number;
}
`,
			'stock.ts': `export class Item {
	constructor(readonly sku: string) {}
	label(): string {
		return this.sku;
	}
}
export enum Mode {
	In = 5,
	Out,
}
export interface Info {
	a: string;
	b: number;
}
export const info: Info = { a: 'x', b: 1 };
`,
			'main.ts': `import { Item as Box, Mode as BoxMode, type Info as BoxInfo } from './shapes';
import { Item, Mode, info, type Info } from './stock';
export function run(): void {
	const b = new Box(3);
	const i = new Item('s');
	const x: BoxInfo = { a: 1 };
	const y: Info = { ...info, b: 2 };
	console.log(b.size(), i.label(), BoxMode.On, Mode.Out, x.a, y.a + y.b);
	console.log(b instanceof Box, (i as unknown) instanceof Box);
}
`,
		},
		['3 s 1 6 1 x2', 'true false'],
	);
});

it('reads the types of a file through a namespace import', async () => {
	await prints(
		{
			'things.ts': THINGS,
			'main.ts': `import * as t from './things';
class Mode {
	readonly name = 'own';
}
class Big extends t.Thing {
	constructor() {
		super(100);
	}
}
export function run(): void {
	const x: t.Thing = new t.Thing(5);
	const s: t.Shape = { w: 2, h: 3 };
	const m: t.Mode = t.Mode.On;
	console.log(x.id, x instanceof t.Thing, t.area(s), m, t.Mode[m]);
	console.log(new Mode().name, t.Thing.made, new Big().id);
}
`,
		},
		['5 true 6 1 On', 'own 1 100'],
	);
});

it('creates a class that is imported under another name, and under both', async () => {
	await prints(
		{
			'things.ts': THINGS,
			'main.ts': `import { Thing as Alias } from './things';
import { Thing } from './things';
export function run(): void {
	const a = new Alias(1);
	const b = new Thing(2);
	console.log(a.id, b.id, a instanceof Alias, Alias.made);
}
`,
		},
		['1 2 true 2'],
	);
});

it('gives an enum of text a module beside the one class of its file', async () => {
	const main = `import { Kind, Hoop } from './kinds';
export function run(): void {
	console.log(Kind.B, new Hoop().n);
}
`;
	const kinds = (a: string, b: string): string => `export enum Kind {
	A = ${a},
	B = ${b},
}
export class Hoop {
	n = 2;
}
`;
	await prints({ 'kinds.ts': kinds(`'a'`, `'b'`), 'main.ts': main }, ['b 2']);
	await prints({ 'kinds.ts': kinds('1', '2'), 'main.ts': main }, ['2 2']);
	expect(reversed({ 'kinds.ts': kinds('1', '2') }).modules.map((m) => m.name)).toEqual(['Hoop']);
});
