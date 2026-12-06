// What the playground's Worker does with a visitor's module: compile it, translate it to
// TypeScript and back, list its macros, and run a macro with the compiler or the interpreter. Plain TypeScript with no Worker API, so the
// documentation tests run it directly, on every sample the playground offers.
import { createInterpreter, type VbaProgram, type VbaProgramOptions } from 'vba-interpreter';
import { tokenizeForHighlight } from 'vba-interpreter/lang';
import { compileProgram, compileToSource } from 'vba-to-js/compile';
import { reverseModule } from 'vba-to-js/reverse';
import { translateModule, type Diagnostic } from 'vba-to-js/translate';
import { PLAYGROUND_LIMITS } from './limits';
import type { Analysis, Executor, Outcome, Problem, Token } from './protocol';

const modulesOf = (source: string): VbaProgramOptions['modules'] => [
	{ name: 'Module1', kind: 'standard', source: source.replace(/\r?\n/g, '\r\n') },
];

const problemsOf = (diagnostics: readonly Diagnostic[]): Problem[] =>
	diagnostics.map((d) => ({
		line: d.span.start.line,
		message: d.message,
		severity: d.severity === 'error' ? 'error' : 'warning',
	}));

const tokensOf = (source: string): Token[] =>
	tokenizeForHighlight(source).map((t) => ({
		kind: t.kind,
		start: t.span.start.offset,
		end: t.span.end.offset,
	}));

/** Translates the module to TypeScript, then writes that TypeScript back as VBA. */
function translateBothWays(source: string): Pick<Analysis, 'typescript' | 'reversed'> {
	const t0 = performance.now();
	const vba = source.replace(/\r?\n/g, '\r\n');
	const ts = translateModule(
		{ name: 'Module1', kind: 'standard', source: vba },
		{ sourceMap: false },
	);
	const t1 = performance.now();
	// LF line breaks, as the page's editor uses.
	const back = reverseModule({ fileName: ts.fileName, source: ts.code }, { newline: '\n' });
	const t2 = performance.now();
	return {
		typescript: { code: ts.code, problems: problemsOf(ts.diagnostics), ms: t1 - t0 },
		reversed: {
			code: back.code,
			problems: problemsOf(back.diagnostics),
			ms: t2 - t1,
			tokens: tokensOf(back.code),
		},
	};
}

/**
 * Compiles the source to JavaScript, translates it to TypeScript and back, and lists its macros
 * and problems, without running it.
 */
export function analyze(source: string): Analysis {
	const started = performance.now();
	const compiled = compileToSource({ modules: modulesOf(source) });
	const compileMs = performance.now() - started;
	return {
		macros: compiled.procedures
			.filter((p) => p.isMacro)
			.map((p) => ({ name: p.name, canRun: p.canRun })),
		problems: compiled.diagnostics.map((d) => ({
			line: d.span.start.line,
			message: d.message,
			severity: d.severity === 'error' ? 'error' : 'warning',
		})),
		tokens: tokensOf(source),
		javascript: compiled.source,
		compileMs,
		...translateBothWays(source),
	};
}

const FACTORIES: Record<Executor, (options: VbaProgramOptions) => VbaProgram> = {
	compiled: compileProgram,
	interpreted: createInterpreter,
};

/**
 * Runs one macro with one executor. MsgBox prints its prompt and answers OK, InputBox answers
 * its default, so both executors see the same answers and their output can be compared.
 */
export async function runMacro(
	source: string,
	macro: string,
	executor: Executor,
): Promise<Outcome> {
	const printed: string[] = [];
	const t0 = performance.now();
	const program = FACTORIES[executor]({
		modules: modulesOf(source),
		session: {
			debug: { print: (line) => printed.push(line) },
			ui: {
				msgBox: (prompt) => {
					printed.push(`[MsgBox] ${prompt}`);
					return 1;
				},
				inputBox: (prompt, _title, defaultText) => {
					printed.push(`[InputBox] ${prompt}`);
					return defaultText;
				},
			},
		},
		limits: PLAYGROUND_LIMITS,
	});
	const t1 = performance.now();
	try {
		const result = await program.run(macro);
		const runMs = performance.now() - t1;
		const detail =
			result.message ??
			(result.error
				? `Error ${result.error.number}: ${result.error.description}${
						result.error.line ? ` (line ${result.error.line})` : ''
					}`
				: '');
		return {
			status: result.status,
			detail,
			printed,
			steps: result.steps ?? 0,
			prepareMs: t1 - t0,
			runMs,
		};
	} finally {
		program.dispose();
	}
}
