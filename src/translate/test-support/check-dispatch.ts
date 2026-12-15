import { expect } from 'vitest';
import { printed as compiledOutput } from '../../compile/test-support/run-vba';
import { reverseModules } from '../../reverse/index';
import { runVba } from '../../reverse/test-support/execute';
import { translateAndRun } from './run';

/** Exercise the same project in the interpreter, compiled JS, emitted TS and reversed VBA. */
export async function check(source: string, classes: Record<string, string>, lines: string[]) {
	const modules = [
		{ name: 'M', kind: 'standard' as const, source },
		...Object.entries(classes).map(([name, source]) => ({ name, kind: 'class' as const, source })),
	];
	const originals = modules.map(({ name, kind, source }) => ({
		name,
		kind,
		code: source,
		fileName: name + (kind === 'class' ? '.cls' : '.bas'),
		diagnostics: [],
	}));
	const expected = await runVba(originals, 'Main');
	expect(expected).toEqual({ lines, error: null });
	expect(await compiledOutput(modules)).toEqual(lines);
	const run = await translateAndRun(modules, 'M', 'Main');
	expect(run.result.diagnostics).toEqual([]);
	expect({ lines: run.printed, error: run.error }).toEqual(expected);
	const back = reverseModules(
		run.result.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	expect(back.diagnostics).toEqual([]);
	expect(await runVba(back.modules, 'Main')).toEqual(expected);
	return back.modules.map((m) => m.code).join('\n');
}
