// Enforces the one-way layering of docs/architecture.md: each layer may import only from itself,
// the layers listed for it and the packages listed for it; tests and test support are exempt.
// Also rejects run-time import cycles between source files (type-only imports are erased), and
// any import of the interpreter itself.
//
// A layer is a top-level folder of src (`translate`, `helpers`, ...) or, inside the compiler
// family, a folder of src/compile (`compile/lower`). The family entry files (`compile/index.ts`,
// `index.ts`) are layers of their own.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));

const COMPILE_PACKAGES = /^(?:vba-interpreter\/(?:lang|semantic|runtime|exec)|acorn)$/;
const FRONT_PACKAGES = /^vba-interpreter\/(?:lang|semantic)$/;
const NONE = /^$/;

interface LayerRule {
	/** Layers it may import (besides itself). */
	readonly layers: readonly string[];
	/** Packages it may import. */
	readonly packages: RegExp;
}

/** Layer -> what it may import. */
const RULES: Readonly<Record<string, LayerRule>> = {
	// The order Office evaluates the parts of a statement in, for the compiler and the translator.
	order: { layers: [], packages: FRONT_PACKAGES },
	// The execution compiler: VBA to sandboxed JavaScript on the runtime.
	'compile/abi': { layers: [], packages: NONE },
	'compile/ir': { layers: [], packages: NONE },
	'compile/rt': { layers: ['compile/abi'], packages: COMPILE_PACKAGES },
	'compile/lower': { layers: ['order', 'compile/abi', 'compile/ir'], packages: COMPILE_PACKAGES },
	'compile/emit': { layers: ['compile/abi', 'compile/ir'], packages: COMPILE_PACKAGES },
	'compile/load': {
		layers: ['compile/abi', 'compile/ir', 'compile/emit', 'compile/rt'],
		packages: COMPILE_PACKAGES,
	},
	// The run-time half: what a standalone module bundles (no compiler, parser or binder).
	'compile/run': {
		layers: ['compile/abi', 'compile/load', 'compile/rt', 'host', 'browser'],
		packages: COMPILE_PACKAGES,
	},
	'compile/pipeline': {
		layers: [
			'compile/abi',
			'compile/ir',
			'compile/lower',
			'compile/emit',
			'compile/load',
			'compile/rt',
			'compile/run',
			'standalone',
		],
		packages: COMPILE_PACKAGES,
	},
	compile: {
		layers: ['compile/abi', 'compile/lower', 'compile/load', 'compile/pipeline', 'compile/run'],
		packages: NONE,
	},
	// The host API (hostClass, values, program types), re-exported from the runtime.
	host: { layers: [], packages: /^vba-interpreter\/(?:runtime|exec)$/ },
	// The platforms: `browser` runs in any engine (a standalone module carries it); `node` reads
	// the machine's files, so no other layer may import it and it never reaches a bundle.
	browser: { layers: [], packages: /^vba-interpreter\/browser$/ },
	node: { layers: [], packages: /^vba-interpreter\/node$/ },
	// Standalone output: the bundles generated at build time and the tree-shaker over them.
	standalone: { layers: [], packages: /^(?:acorn|@babel\/parser|@babel\/types)$/ },
	// The readable translator: VBA to TypeScript and back, and the helpers its output imports.
	bridge: { layers: [], packages: /^vba-interpreter\/lang$/ },
	helpers: { layers: ['bridge', 'browser'], packages: /^vba-interpreter\/(?:runtime|semantic)$/ },
	front: { layers: ['bridge'], packages: FRONT_PACKAGES },
	ts: { layers: ['bridge'], packages: NONE },
	translate: { layers: ['order', 'bridge', 'front', 'ts', 'standalone'], packages: FRONT_PACKAGES },
	// `@babel/types` only for types (checked below): it is the parser's AST, erased at build.
	reverse: {
		layers: ['bridge', 'front'],
		packages: /^(?:@babel\/parser|@babel\/types|vba-interpreter\/lang)$/,
	},
	cli: { layers: ['compile', 'translate', 'reverse'], packages: /^node:(?:fs|path|process|url)$/ },
	'': { layers: ['compile', 'translate', 'reverse', 'host'], packages: NONE },
};

function sources(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		// (A program that the tests translate may import in a circle.)
		if (name === '__projects__') return [];
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return name === 'test-support' ? [] : sources(path);
		return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
	});
}

const layerOf = (file: string): string => {
	const rel = relative(SRC, file).split(/[\\/]/);
	if (rel.length === 1) return '';
	if (rel[0] === 'compile') return rel.length === 2 ? 'compile' : `compile/${rel[1]}`;
	return rel[0] as string;
};

/** Module specifiers a file imports; `runtime` leaves out `import type` (erased, so no cycle). */
function imports(file: string, runtime = false): string[] {
	const text = readFileSync(file, 'utf8');
	return [...text.matchAll(/^(?:import|export)(\s+type)?[^'"]*from\s+'([^']+)'/gm)]
		.filter((m) => !runtime || m[1] === undefined)
		.map((m) => m[2] as string);
}

/** The file a relative specifier names: `x.ts`, else `x/index.ts`. */
function resolveLocal(from: string, spec: string): string {
	const base = resolve(dirname(from), spec);
	try {
		statSync(`${base}.ts`);
		return `${base}.ts`;
	} catch {
		return join(base, 'index.ts');
	}
}

describe('layering', () => {
	const files = sources(SRC);

	it('imports only downward and only allowed packages', () => {
		const problems: string[] = [];
		for (const file of files) {
			const layer = layerOf(file);
			const rule = RULES[layer];
			if (!rule) {
				problems.push(`${relative(SRC, file)}: unknown layer ${layer}`);
				continue;
			}
			for (const spec of imports(file)) {
				if (spec.startsWith('.')) {
					const target = layerOf(resolveLocal(file, spec));
					if (target !== layer && !rule.layers.includes(target)) {
						problems.push(`${relative(SRC, file)} imports ${spec} (${layer} -> ${target})`);
					}
				} else if (!rule.packages.test(spec)) {
					problems.push(`${relative(SRC, file)} imports package ${spec}`);
				}
			}
		}
		expect(problems).toEqual([]);
	});

	it('imports @babel/types for types only', () => {
		const runtime = files.filter((f) => imports(f, true).includes('@babel/types'));
		expect(runtime.map((f) => relative(SRC, f))).toEqual([]);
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
