// Projects with folders: each file is a module with a name of its own, which the imports of it find.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function project(files: Record<string, string>, entry: string) {
	const { modules, diagnostics } = reverseModules(
		Object.entries(files).map(([fileName, source]) => ({ fileName, source })),
	);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const names = modules.map((m) => m.name).filter((n) => !n.startsWith('Ts'));
	return { names, printed: await runVba(modules, entry) };
}

it('finds the index file of a folder', async () => {
	const { names, printed } = await project(
		{
			'src/app.ts': `import { size } from './shapes';\nimport { size as big } from './rooms/index.js';
export function main(): void { console.log(size, big); }\n`,
			'src/shapes/index.ts': `export * from './circle';\n`,
			'src/shapes/circle.ts': `export const size = 1;\n`,
			'src/rooms/index.ts': `export const size = 20;\n`,
		},
		'app.main',
	);
	expect(printed).toEqual({ lines: ['1 20'], error: null });
	expect(names).toEqual(expect.arrayContaining(['app', 'shapes', 'rooms']));
});

it('tells files of one name apart by their folders', async () => {
	const { names, printed } = await project(
		{
			'index.ts': `import { a } from './lib/utils';\nimport { a as b } from './ui/utils';
export function main(): void { console.log(a(), b()); }\n`,
			'lib/utils.ts': `let n = 1;\nexport const a = (): number => n++;\n`,
			'ui/utils.ts': `let n = 5;\nexport const a = (): number => n++;\n`,
		},
		'index.main',
	);
	expect(printed).toEqual({ lines: ['1 5'], error: null });
	expect(names).toEqual(['index', 'libUtils', 'uiUtils']);
});

it('reads @/ as the root of the sources, and names with dots', async () => {
	const { names, printed } = await project(
		{
			'src/main.ts': `import { a } from '@/lib/date.utils';\nimport './setup.local';
export function main(): void { console.log(a.n); }\n`,
			'src/lib/date.utils.ts': `export const a = { n: 1 };\n`,
			'src/setup.local.ts': `import { a } from './lib/date.utils';\na.n = 7;\n`,
		},
		'main.main',
	);
	expect(printed).toEqual({ lines: ['7'], error: null });
	expect(names).toEqual(['main', 'dateUtils', 'setupLocal']);
});

it('finds files that are given without their folders', async () => {
	const { printed } = await project(
		{
			'app.ts': `import { one } from '../lib/numbers';\nexport function main(): void { console.log(one); }\n`,
			'numbers.ts': `export const one = 1;\n`,
		},
		'app.main',
	);
	expect(printed).toEqual({ lines: ['1'], error: null });
});
