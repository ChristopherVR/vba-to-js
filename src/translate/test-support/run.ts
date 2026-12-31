// Runs a small translated project in the test process: the modules are written to a temporary
// folder, import the helpers source and a host object the test gives, and `Debug.Print` lines are
// collected.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { configureHelpers, type HelperOptions } from '../../helpers/index';
import type { VbaModuleInput } from '../../front/project';
import { translateModules, type TranslateOptions, type TranslateResult } from '../index';
import { hasHostModule } from '../options';

/** The helpers module the generated code imports (the source, so tests need no build). */
const HELPERS = fileURLToPath(new URL('../../helpers/index.ts', import.meta.url)).replace(
	/\\/g,
	'/',
);

let folder: string | undefined;
let runs = 0;

/** A translation, and what calling `entry` of module `main` printed (or the error it raised). */
export async function translateAndRun(
	modules: readonly VbaModuleInput[],
	main: string,
	entry: string,
	host: Record<string, unknown> = {},
	options: HelperOptions = {},
	translate: TranslateOptions = {},
	args: readonly unknown[] = [],
): Promise<{ result: TranslateResult; printed: string[]; error: unknown; value: unknown }> {
	const result = translateModules(modules, {
		...translate,
		helpersImport: HELPERS,
		sourceMap: false,
	});
	folder ??= mkdtempSync(join(tmpdir(), 'vba-to-js-run-'));
	const dir = join(folder, String(++runs));
	mkdirSync(dir, { recursive: true });
	for (const m of result.modules) writeFileSync(join(dir, m.fileName), m.code);
	// A project with a module called Host reads the host object from the other name.
	const hostFile = hasHostModule(modules.map((m) => m.name)) ? 'vba-host.ts' : 'host.ts';
	writeFileSync(
		join(dir, hostFile),
		'export const host: any = (globalThis as any).__vbaToJsRunHost;\n',
	);
	(globalThis as Record<string, unknown>).__vbaToJsRunHost = host;
	const printed: string[] = [];
	configureHelpers({ ...options, debug: { print: (line: string) => void printed.push(line) } });
	let error: unknown = null;
	let value: unknown;
	try {
		const module = (await import(
			/* @vite-ignore */ pathToFileURL(join(dir, `${main}.ts`)).href
		)) as Record<string, (...a: readonly unknown[]) => unknown>;
		value = await module[entry]?.(...args);
	} catch (e) {
		error = e;
	} finally {
		delete (globalThis as Record<string, unknown>).__vbaToJsRunHost;
		configureHelpers({} as never);
	}
	return { result, printed, error, value };
}
