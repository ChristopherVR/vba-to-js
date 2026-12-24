// A standalone module compiled with `debugger: true` pauses, steps and shows its variables.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { compileToModule, type DebugCommand, type ProgramDebugger } from '../compile/index';
import type { createStandalone } from '../compile/run/standalone';

const root = mkdtempSync(join(tmpdir(), 'vba-debug-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const modules = [
	{
		name: 'M',
		kind: 'standard' as const,
		source:
			'Sub Main()\nDim n As Long, k As New K\nn = 4\nk.Total = n\nn = n + 1\nn = n + 1\nEnd Sub',
	},
	{ name: 'K', kind: 'class' as const, source: 'Public Total As Long' },
];

type Create = (
	options?: Parameters<typeof createStandalone>[2],
) => ReturnType<typeof createStandalone>;

async function load(name: string, debug: boolean): Promise<Create> {
	const { code, diagnostics } = await compileToModule({ modules, debugger: debug });
	expect(diagnostics).toEqual([]);
	const file = join(root, `${name}.mjs`);
	writeFileSync(file, code);
	const loaded = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
		createProgram: Create;
	};
	return loaded.createProgram;
}

describe('a debugged standalone module', () => {
	it('stops at a breakpoint, steps and answers the names of variables', async () => {
		const create = await load('debug', true);
		const seen: unknown[] = [];
		const debug: ProgramDebugger = {
			breakpoints: [{ module: 'M', line: 5 }],
			async onPause({ reason, stack }, inspector): Promise<DebugCommand> {
				const n = await inspector!.evaluate('N');
				seen.push(reason, stack[0]?.line, n.ok && n.result.value);
				if (reason !== 'breakpoint') return 'continue';
				const k = (await inspector!.variables()).find((v) => v.name === 'k');
				seen.push(k?.members?.map((m) => [m.name, m.value]));
				seen.push((await inspector!.evaluate('n + 1')).ok, (await inspector!.assign('n = 9')).ok);
				return 'stepOver';
			},
		};
		const program = create({ debugger: debug });
		expect(program.supportsDebugger).toBe(true);
		expect((await program.run('Main')).status).toBe('completed');
		expect(seen).toEqual(['breakpoint', 5, 4, [['Total', 4]], false, false, 'step', 6, 5]);
	});

	it('runs without one, and refuses one it was not compiled for', async () => {
		const create = await load('undebugged', true);
		expect((await create().run('Main')).status).toBe('completed');
		const plain = await load('plain', false);
		expect(plain().supportsDebugger).toBe(false);
		expect(() => plain({ debugger: { onPause: () => 'continue' } })).toThrow(TypeError);
	});
});
