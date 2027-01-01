// Test helper: runs a TypeScript program and the VBA the reverse translator writes for it, and
// gives back what each printed, so a test can check that the substitutes behave as the
// TypeScript did. The TypeScript prints with console.log; the VBA with Debug.Print (which
// console.log becomes), captured from vba-interpreter.
import { format } from 'node:util';
import { createInterpreter } from 'vba-interpreter';
import { browserPlatform, MemoryFileSystem } from 'vba-interpreter/browser';
import type { ReversedModule } from '../index';

/** What a run printed, one entry per line, and the error that ended it, if any. */
export interface Printed {
	readonly lines: readonly string[];
	readonly error: string | null;
}

/** Runs `entry` with console.log captured. */
export async function runTypeScript(entry: () => unknown): Promise<Printed> {
	const lines: string[] = [];
	const original = console.log;
	console.log = (...args: unknown[]) => {
		lines.push(...format(...args).split('\n'));
	};
	try {
		await entry();
		return { lines, error: null };
	} catch (e) {
		return { lines, error: e instanceof Error ? e.message : String(e) };
	} finally {
		console.log = original;
	}
}

/** A module as the editor makes one with "Require Variable Declaration": every variable needs a Dim. */
const strict = (code: string): string =>
	/^Option Explicit\b/im.test(code)
		? code
		: code.replace(
				/^(?:VERSION[\s\S]*?^END\r?\n)?(?:Attribute .*\r?\n)*/m,
				'$&Option Explicit\r\n',
			);

/** A drive in memory with a folder for temporary files. */
const files = () =>
	browserPlatform({
		files: new MemoryFileSystem({ files: { 'C:/Temp/other.txt': '' } }),
		env: { TEMP: 'C:\\Temp' },
	});

/**
 * Compiles the modules and runs the procedure `entry` with Debug.Print captured. `implicit` is for a
 * program that has variables without a Dim on purpose.
 */
export async function runVba(
	modules: readonly ReversedModule[],
	entry: string,
	implicit = false,
): Promise<Printed> {
	const lines: string[] = [];
	const program = createInterpreter({
		modules: modules.map((m) => ({
			name: m.name,
			kind: m.kind,
			source: implicit ? m.code : strict(m.code),
			...(m.basic && { basic: true }),
		})),
		session: {
			debug: { print: (text) => lines.push(...text.split(/\r?\n/)) },
			platform: files(),
		},
		limits: { maxSteps: 5_000_000, maxMillis: 20_000 },
	});
	try {
		const compile = program.diagnostics.filter((d) => d.severity === 'error');
		if (compile.length > 0)
			return {
				lines,
				error: compile.map((d) => `${d.module}: ${d.message}`).join('; '),
			};
		const result = await program.run(entry);
		if (result.ok) return { lines, error: null };
		const e = result.error;
		return {
			lines,
			error: e
				? `${e.description} (${e.module ?? '?'}.${e.procedure ?? '?'} line ${e.line ?? '?'})`
				: (result.message ?? result.status),
		};
	} finally {
		program.dispose();
	}
}
