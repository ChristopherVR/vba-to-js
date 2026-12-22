// Test helper: compiles VBA modules with `compileProgram`, captures Debug.Print output and runs a
// procedure. A single string is one standard module named Module1.
import type { VbaProgramOptions, VbaRunResult, VbaSourceModule } from 'vba-interpreter/exec';
import type { Value } from 'vba-interpreter/runtime';
import { compileProgram, type CompileOptions } from '../pipeline/compile';

export interface VbaRun {
	readonly result: VbaRunResult;
	readonly output: string[];
	readonly diagnostics: readonly string[];
}

export type Modules = string | readonly VbaSourceModule[];

export const toModules = (m: Modules): readonly VbaSourceModule[] =>
	typeof m === 'string' ? [{ name: 'Module1', kind: 'standard', source: m }] : m;

/** A debug build that never pauses: it runs as the ordinary one does. */
export const DEBUGGED: Partial<CompileOptions> = {
	debugger: { onPause: async () => 'continue' as const },
};

export async function runVba(
	modules: Modules,
	entry = 'Main',
	options: Partial<Omit<CompileOptions, 'modules'>> & { args?: Value[] } = {},
): Promise<VbaRun> {
	const output: string[] = [];
	const { args, ...rest } = options;
	const programOptions: CompileOptions = {
		...rest,
		modules: toModules(modules),
		session: {
			debug: { print: (line: string) => output.push(line) } as never,
			...rest.session,
		},
	} satisfies VbaProgramOptions;
	const program = compileProgram(programOptions);
	const result = await program.run(entry, args ?? []);
	program.dispose();
	return {
		result,
		output,
		diagnostics: program.diagnostics.map((d) => `${d.module} ${d.span.start.line}: ${d.message}`),
	};
}

/** Runs `Main` and returns its Debug.Print lines, failing on any error. */
export async function printed(
	modules: Modules,
	options: Parameters<typeof runVba>[2] = {},
): Promise<string[]> {
	const r = await runVba(modules, 'Main', options);
	if (!r.result.ok) {
		throw new Error(`run failed: ${JSON.stringify(r.result.error)} ${r.diagnostics.join('; ')}`);
	}
	return r.output;
}
