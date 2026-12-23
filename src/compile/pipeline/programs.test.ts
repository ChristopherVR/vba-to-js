// Programs whose output is the interpreter's (`__programs__/programs.txt`, in the format of the
// translator's `__parity__`), which the compiled program prints too, debugged or not. A program that
// also translates to the same result belongs in `__parity__` instead.
// Where Excel was seen to do something else (the order of `Mid`), or Microsoft's reference says so
// (an array variable takes only an array of its own element type), the output is that. It is also
// that of the interpreter after 0.2.119 for the rules docs/guide/compatibility.md lists as newer.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	filesFor,
	outcome,
	parsePrograms,
	type Program,
} from '../../translate/test-support/programs';
import { compileProgram, type CompileOptions } from '../index';

const PROGRAMS = parsePrograms(
	readFileSync(new URL('./__programs__/programs.txt', import.meta.url), 'utf8').replace(/\r/g, ''),
);

async function run(p: Program, options: Partial<CompileOptions> = {}): Promise<string> {
	const printed: string[] = [];
	const program = compileProgram({
		modules: p.modules,
		session: {
			...filesFor(p),
			debug: { print: (line) => printed.push(line) },
		},
		...options,
	});
	expect(program.diagnostics).toEqual([]);
	const { error } = await program.run('Main');
	program.dispose();
	return outcome(printed, error);
}

describe('programs print what the interpreter prints', () => {
	it.each(PROGRAMS.map((p) => [p.name, p] as const))('%s', async (_name, p) => {
		expect(await run(p)).toBe(p.prints);
		const onPause = async () => 'continue' as const;
		expect(await run(p, { debugger: { onPause } })).toBe(p.prints);
		const stepping = { breakOnEntry: true, onPause: async () => 'stepInto' as const };
		expect(await run(p, { debugger: stepping })).toBe(p.prints);
	});
});
