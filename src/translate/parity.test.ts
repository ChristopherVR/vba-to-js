// Whole programs whose output is known: the compiled program, the translated TypeScript and the VBA
// that translates back from it all print the same. Each program in `__parity__` is its modules
// (`--- Name kind`) and what `Main` prints, with `error n` last when it stops on an error.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { VbaModuleInput } from '../front/project';
import { runVba as runCompiled } from '../compile/test-support/run-vba';
import { reverseModules } from '../reverse/index';
import { translateAndRun } from './test-support/run';

interface Program {
	readonly name: string;
	readonly modules: VbaModuleInput[];
	readonly prints: string;
}

function programs(text: string): Program[] {
	return text
		.split(/^=== /m)
		.slice(1)
		.map((block) => {
			const [name = '', ...parts] = block.split(/\n--- /);
			const modules: VbaModuleInput[] = [];
			let prints = '';
			for (const part of parts) {
				const end = part.indexOf('\n');
				const [title = '', kind] = part.slice(0, end).split(' ');
				if (kind === undefined) prints = part.slice(end + 1).replace(/\n$/, '');
				else modules.push({ name: title, kind: kind as 'standard', source: part.slice(end + 1) });
			}
			return { name, modules, prints };
		});
}

const lines = (printed: readonly string[], error: unknown): string =>
	[...printed, ...(error ? [`error ${(error as { number?: number }).number}`] : [])].join('\n');

const PROGRAMS = programs(
	readFileSync(new URL('./__parity__/programs.txt', import.meta.url), 'utf8').replace(/\r/g, ''),
);

describe('compiled, translated and translated back', () => {
	it.each(PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		const compiled = await runCompiled(p.modules);
		expect(lines(compiled.output, compiled.result.error)).toBe(p.prints);
		const run = await translateAndRun(p.modules, 'M', 'Main');
		expect(lines(run.printed, run.error)).toBe(p.prints);
		const back = reverseModules(
			run.result.modules.map((m) => ({ fileName: m.fileName, source: m.code })),
		);
		const again = await runCompiled(
			back.modules.map((m) => ({ name: m.name, kind: m.kind, source: m.code })),
		);
		expect(again.diagnostics).toEqual([]);
		expect(lines(again.output, again.result.error)).toBe(p.prints);
	});
});
