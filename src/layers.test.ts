// Enforces the one-way layering of docs/architecture.md: each layer may import only from itself,
// the layers below it and vba-interpreter; tests and test support are exempt. Also rejects import
// run-time import cycles between source files (type-only imports are erased), and any import of the interpreter itself.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));

/** Layer -> layers it may import (besides itself). */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
	abi: [],
	ir: [],
	rt: ['abi'],
	lower: ['abi', 'ir'],
	emit: ['abi', 'ir'],
	load: ['abi', 'ir', 'emit', 'rt'],
	pipeline: ['abi', 'ir', 'lower', 'emit', 'load', 'rt'],
	'': ['abi', 'ir', 'rt', 'lower', 'emit', 'load', 'pipeline'],
};
const ALLOWED_PACKAGES = /^(?:vba-interpreter\/(?:lang|semantic|runtime|exec)|acorn)$/;

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return name === 'test-support' ? [] : sources(path);
		return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
	});
}

const layerOf = (file: string): string => {
	const rel = relative(SRC, file).split(/[\/]/);
	return rel.length === 1 ? '' : (rel[0] as string);
};

/** Module specifiers a file imports; `runtime` leaves out `import type` (erased, so no cycle). */
function imports(file: string, runtime = false): string[] {
	const text = readFileSync(file, 'utf8');
	return [...text.matchAll(/^(?:import|export)(\s+type)?[^'"]*from\s+'([^']+)'/gm)]
		.filter((m) => !runtime || m[1] === undefined)
		.map((m) => m[2] as string);
}

const resolveLocal = (from: string, spec: string): string => `${resolve(dirname(from), spec)}.ts`;

describe('layering', () => {
	const files = sources(SRC);

	it('imports only downward and only allowed packages', () => {
		const problems: string[] = [];
		for (const file of files) {
			const layer = layerOf(file);
			const allowed = ALLOWED[layer];
			if (!allowed) {
				problems.push(`${relative(SRC, file)}: unknown layer ${layer}`);
				continue;
			}
			for (const spec of imports(file)) {
				if (spec.startsWith('.')) {
					const target = layerOf(resolveLocal(file, spec));
					if (target !== layer && !allowed.includes(target)) {
						problems.push(`${relative(SRC, file)} imports ${spec} (${layer} -> ${target})`);
					}
				} else if (!ALLOWED_PACKAGES.test(spec)) {
					problems.push(`${relative(SRC, file)} imports package ${spec}`);
				}
			}
		}
		expect(problems).toEqual([]);
	});

	it('has no import cycles', () => {
		const graph = new Map(
			files.map((f) => [
				f,
				imports(f, true)
					.filter((s) => s.startsWith('.'))
					.map((s) => resolveLocal(f, s)),
			]),
		);
		const state = new Map<string, 'visiting' | 'done'>();
		const cycles: string[] = [];
		const visit = (f: string, path: string[]): void => {
			if (state.get(f) === 'done') return;
			if (state.get(f) === 'visiting') {
				cycles.push([...path.slice(path.indexOf(f)), f].map((p) => relative(SRC, p)).join(' -> '));
				return;
			}
			state.set(f, 'visiting');
			for (const next of graph.get(f) ?? []) visit(next, [...path, f]);
			state.set(f, 'done');
		};
		for (const f of files) visit(f, []);
		expect(cycles).toEqual([]);
	});
});
