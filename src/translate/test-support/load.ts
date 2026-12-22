// Loads a translated project in the test process and gives what its modules export, for tests that
// call them as JavaScript does.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect } from 'vitest';
import type { VbaModuleInput } from '../../front/project';
import { translateModules, type TranslateOptions } from '../index';

export const HELPERS = fileURLToPath(new URL('../../helpers/index.ts', import.meta.url)).replace(
	/\\/g,
	'/',
);

/** Translates and imports a project; `host` is what its host module exports. */
export async function loadTranslated(
	modules: readonly VbaModuleInput[],
	options: TranslateOptions,
	host: Record<string, unknown> = {},
) {
	const result = translateModules(modules, { helpersImport: HELPERS, ...options });
	expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const dir = mkdtempSync(join(tmpdir(), 'vba-to-js-exact-'));
	for (const m of result.modules) writeFileSync(join(dir, m.fileName), m.code);
	(globalThis as Record<string, unknown>).__exactHost = host;
	writeFileSync(
		join(dir, 'host.ts'),
		'export const host: any = (globalThis as any).__exactHost;\n',
	);
	const exported: Record<string, any> = {};
	for (const m of result.modules)
		exported[m.name] = await import(
			/* @vite-ignore */ pathToFileURL(join(dir, `${m.name}.ts`)).href
		);
	return { result, exported, code: result.modules.map((m) => m.code).join('\n') };
}
