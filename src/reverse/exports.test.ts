// Everything a hand-written file can say to share a declaration, and file names VBA has no module for.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

const reversed = (files: Record<string, string>) =>
	reverseModules(Object.entries(files).map(([fileName, source]) => ({ fileName, source })));

async function printed(files: Record<string, string>, entry: string): Promise<unknown> {
	const { modules, diagnostics } = reversed(files);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	return runVba(modules, entry);
}

const SHARED = {
	'shapes.ts': `class Box {
	constructor(public size: number) {}
	area(): number {
		return this.size * this.size;
	}
}
function make(n: number): Box {
	return new Box(n);
}
const A = 1,
	B = 2;
let hits = 0;
function hit(): void {
	hits++;
}
type Pair = { a: number; b: number };
export { Box, make as build, B, hit as default, hits };
export type { Pair };
`,
	'Circle.ts': `export default class {
	r = 2;
	area(): number {
		return 3 * this.r * this.r;
	}
}
`,
	'config.ts': `export default { name: 'cfg', limit: 5 };
`,
	'index.ts': `export * from '../shapes';
export { default as Circle } from '../Circle';
import cfg from '../config';
export { cfg as settings };
export * as inner from '../shapes';
`,
	'main.ts': `import hit, { build, B as two, hits } from './shapes';
import * as shapes from './shapes';
import Round from './Circle';
import { Box, Circle, settings, build as again } from './lib';
import * as lib from './lib/index';
export default function main(): void {
	const b = build(3);
	console.log(b.area(), two);
	hit();
	shapes.default();
	console.log(hits, shapes.build(4).area());
	const r = new Round();
	const c: Circle = new Circle();
	console.log(r.area(), c.area(), new Box(5).area(), again(6).area());
	console.log(settings.name, settings.limit);
	console.log(lib.build(7).area(), lib.settings.limit);
}
`,
};

it('reads export lists, default exports and re-exports', async () => {
	expect(await printed(SHARED, 'main.main')).toMatchObject({
		lines: ['9 2', '2 16', '12 12 25 36', 'cfg 5', '49 5'],
	});
});

it('gives files that VBA has no module name for another one', async () => {
	const files = {
		'user.service.ts': `export enum Color { Red, Green }
export class User { constructor(public name: string) {} }
export function greet(u: User): string { return 'hi ' + u.name; }
`,
		'app-main.ts': `import { User as Person, greet, Color as C } from './user.service';
export function start(): void {
	const p: Person = new Person('Ann');
	const c: C = C.Green;
	console.log(greet(p), c);
}
`,
};
	expect(await printed(files, 'appMain.start')).toMatchObject({ lines: ['hi Ann 1'] });
	expect(reversed(files).modules.map((m) => m.fileName)).toEqual(
		expect.arrayContaining(['appMain.bas', 'userService.bas', 'User.cls']),
	);
});

it('keeps what no list exports Private, and says which names it cannot find', () => {
	const { modules, diagnostics } = reversed({
		'a.ts': 'const x = 1, y = 2;\nexport { x, gone };\n',
	});
	expect(modules[0]?.code).toContain('Public Const x = 1');
	expect(modules[0]?.code).toContain('Private Const y = 2');
	expect(diagnostics.filter((d) => d.severity === 'error')).not.toEqual([]);
});

it('writes a constant of an enum as a Long, which VBA has no other form for', () => {
	const { modules } = reversed({
		'a.ts': 'export enum C { Red, Green }\nexport function f(): C {\n\tconst c: C = C.Green;\n\treturn c;\n}\n',
	});
	expect(modules[0]?.code).toContain('Const c As Long = Green');
});
