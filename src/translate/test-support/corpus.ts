// Test helper: the vba-interpreter conformance corpus (VBA programs with the output Excel gave),
// read from a checkout as the compiler's conformance suite does, and a runner that translates a
// case to TypeScript, writes it to a temporary folder and runs it on the helpers.
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VbaAbort, VbaRuntimeError } from 'vba-interpreter/runtime';
import { configureHelpers, browserPlatform, MemoryFileSystem } from '../../helpers/index';
import { OFFICE_HOST_GLOBALS, translateModules, type TranslatedModule } from '../index';

export interface CorpusExpected {
	readonly output: readonly string[];
	readonly result: string | null;
	readonly error: { readonly number: number; readonly description: string } | null;
	readonly ended: boolean;
}

export interface CorpusCase {
	readonly name: string;
	readonly modules: readonly { name: string; kind: 'standard' | 'class'; source: string }[];
	readonly isFunction: boolean;
	readonly expected: CorpusExpected | undefined;
}

interface Runner {
	loadConformanceCases(): CorpusCase[];
	sameOutcome(a: CorpusExpected, b: CorpusExpected): boolean;
	/** Runs a case on an executor (`createInterpreter`) and gives its outcome. */
	runConformanceCase(compile: (options: never) => unknown, c: CorpusCase): Promise<CorpusExpected>;
	CAPTURE_LOCALE: unknown;
}

const pkg = dirname(createRequire(import.meta.url).resolve('vba-interpreter/package.json'));
const root = fileURLToPath(new URL('../../../', import.meta.url));
const runnerPath =
	[process.env.VBA_INTERPRETER_DIR, join(root, '..', 'vba-to-js-deps', 'vba-interpreter'), pkg]
		.filter((d): d is string => typeof d === 'string' && d !== '')
		.map((d) => join(d, 'src', 'conformance', 'run.ts'))
		.find((f) => existsSync(f)) ?? '';

/** Whether a checkout with the corpus was found. */
export const corpusAvailable = runnerPath !== '';

export const loadRunner = async (): Promise<Runner> =>
	(await import(/* @vite-ignore */ runnerPath)) as Runner;

/** The helpers module the generated code imports (the source, so tests need no build). */
const HELPERS = fileURLToPath(new URL('../../helpers/index.ts', import.meta.url)).replace(
	/\\/g,
	'/',
);

/** Options that let the corpus's sink module reach the test's host object. */
export const corpusOptions = {
	helpersImport: HELPERS,
	hostGlobals: [...OFFICE_HOST_GLOBALS, 'ConformanceOutput'],
};

/** Translates a case's modules. */
export const translateCase = (c: CorpusCase, async = false): readonly TranslatedModule[] =>
	translateModules(c.modules, { ...corpusOptions, async }).modules;

const HOST_SOURCE = `// The host object of the conformance runs: ConformanceOutput collects the lines.
export const host: any = (globalThis as any).__vbaToJsHost;
`;

/** A turn of the event loop. A timer would take 15 ms on Windows. */
const tick = (): Promise<void> => new Promise((done) => setImmediate(done));

/** The memory file system, every operation of which answers later. */
export const slowFiles = (): MemoryFileSystem =>
	new Proxy(new MemoryFileSystem(), {
		get(target, key) {
			const value: unknown = Reflect.get(target, key, target);
			if (typeof value !== 'function') return value;
			return async (...args: unknown[]): Promise<unknown> => {
				await tick();
				return Reflect.apply(value, target, args);
			};
		},
	});

let folder: string | undefined;

/** Runs a translated case and returns what it did, in the corpus's result shape. */
export async function runTranslated(
	c: CorpusCase,
	modules: readonly TranslatedModule[],
	locale: unknown,
	/** The host and the file system answer with Promises. */
	later = false,
): Promise<CorpusExpected> {
	folder ??= mkdtempSync(join(tmpdir(), 'vba-to-js-corpus-'));
	// A fresh module URL keeps repeated executions from sharing an earlier run's host.
	const dir = mkdtempSync(join(folder, c.name + '-'));
	for (const m of modules) writeFileSync(join(dir, m.fileName), m.code);
	writeFileSync(join(dir, 'host.ts'), HOST_SOURCE);
	const output: string[] = [];
	(globalThis as Record<string, unknown>).__vbaToJsHost = {
		ConformanceOutput: {
			Add: (s: unknown): unknown =>
				later ? tick().then(() => output.push(String(s))) : void output.push(String(s)),
		},
		// Called by every procedure of the asynchronous runs (a microtask: some recurse deeply).
		Remote: { Tick: () => Promise.resolve() },
	};
	// Match the interpreter and compiled corpus harness: each file case starts
	// inside its own empty in-memory directory and has no ambient disk access.
	const files = c.modules.some((m) => m.name === 'HarnessFiles');
	configureHelpers({
		locale,
		...(files
			? { platform: browserPlatform({ files: later ? slowFiles() : new MemoryFileSystem() }) }
			: {}),
	} as never);
	const load = (name: string) =>
		import(/* @vite-ignore */ pathToFileURL(join(dir, `${name}.ts`)).href);
	let result: string | null = null;
	let error: CorpusExpected['error'] = null;
	let ended = false;
	try {
		if (files) await ((await load('HarnessFiles')) as { Enter(): unknown }).Enter();
		const main = (await load('Conformance')) as { Main: () => unknown };
		const value = await main.Main();
		if (c.isFunction) {
			const harness = (await load('Harness')) as { Show: (v: unknown) => string };
			result = await harness.Show(value);
		}
	} catch (e) {
		if (process.env.CORPUS_STACK) console.log((e as Error).stack);
		if (e instanceof VbaAbort && e.reason === 'end') ended = true;
		else if (e instanceof VbaRuntimeError) error = { number: e.number, description: e.description };
		else error = { number: -1, description: String(e) };
	} finally {
		delete (globalThis as Record<string, unknown>).__vbaToJsHost;
		configureHelpers();
	}
	return { output, result, error, ended };
}
