// Files in folders. A VBA project is one flat list of modules, so each file gets a module name of its
// own and the imports say that name: `./shapes` is `shapes/index.ts`, whose module is `shapes`, and
// `a/utils.ts` beside `b/utils.ts` are `aUtils` and `bUtils`. Every later pass reads `./name`.
import type * as B from '@babel/types';
import { rewrite } from './desugar/rewrite';
import { fileHeader, isHelpersSource } from './file-header';
import type { TsSource } from './source';

interface SourceFile {
	fileName: string;
	readonly source: TsSource;
}

const EXTENSION = /(?:\.d)?\.[cm]?[jt]sx?$/i;
/** `@/lib/x`, `~/lib/x` and `#/lib/x`, the usual names of the root of the sources. */
const ROOT = /^[@~#]\//;

interface Place {
	readonly file: SourceFile;
	/** The module name a translated file says; a hand-written one has that of its path. */
	readonly said: string | null;
	readonly handwritten: boolean;
	/** The folders from the one all files are in, and the name without its extension. */
	readonly folders: readonly string[];
	readonly base: string;
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const camel = (words: readonly string[]): string =>
	words.map((w, i) => (i ? capital(w) : w)).join('');

/** `stack.test` is no name: `stackTest`. */
const undotted = (base: string): string => camel(base.split('.').filter((w) => w !== ''));

function partsOf(path: string): string[] {
	const out: string[] = [];
	for (const part of path.replace(/\\/g, '/').split('/')) {
		if (part === '' || part === '.') continue;
		if (part === '..' && out.length && out.at(-1) !== '..') out.pop();
		else out.push(part);
	}
	return out;
}

function placesOf(files: readonly SourceFile[], helpersModule: string): Place[] {
	const all = files.map((f) => partsOf(f.fileName));
	let common = 0;
	const first = all[0] ?? [];
	while (
		common < first.length - 1 &&
		all.every((p) => p.length - 1 > common && p[common] === first[common])
	)
		common++;
	return files.map((file, i) => {
		const parts = (all[i] ?? []).slice(common);
		const base = (parts.pop() ?? '').replace(EXTENSION, '');
		const { name: said, translated } = fileHeader(file.source, helpersModule);
		return { file, said, handwritten: !translated, folders: parts, base };
	});
}

/** The module name of each file. */
function namesOf(places: readonly Place[]): string[] {
	// How much of the path the name takes: more when another file has the same.
	const depth = places.map(() => 0);
	const nameAt = (p: Place, more: number): string => {
		if (p.said !== null) return p.said;
		if (!p.handwritten) return p.base;
		const isIndex = p.base.toLowerCase() === 'index' && p.folders.length > 0;
		const words = isIndex ? p.folders : [...p.folders, undotted(p.base)];
		const taken = words.slice(Math.max(0, words.length - 1 - more));
		// (`shapes.ts` beside `shapes/index.ts`.)
		return camel([...taken, ...(isIndex && more >= words.length ? ['index'] : [])]);
	};
	for (let pass = 0; pass < 20; pass++) {
		const names = places.map((p, i) => nameAt(p, depth[i] ?? 0));
		const groups = new Map<string, number[]>();
		names.forEach((n, i) =>
			groups.set(n.toLowerCase(), [...(groups.get(n.toLowerCase()) ?? []), i]),
		);
		let changed = false;
		for (const same of groups.values()) {
			if (same.length < 2) continue;
			for (const i of same) {
				const place = places[i] as Place;
				const now = depth[i] ?? 0;
				if (nameAt(place, now + 1) === names[i]) continue;
				depth[i] = now + 1;
				changed = true;
			}
		}
		if (!changed) return names;
	}
	return places.map((p, i) => nameAt(p, depth[i] ?? 0));
}

const keyOf = (parts: readonly string[]): string => parts.join('/').toLowerCase();

/** Gives each file a module name of its own, and the imports of hand-written files these names. */
export function flattenPaths(files: readonly SourceFile[], helpersModule: string): void {
	const places = placesOf(files, helpersModule);
	const names = namesOf(places);
	const byPath = new Map<string, string>();
	const byBase = new Map<string, string[]>();
	places.forEach((p, i) => {
		const name = names[i] as string;
		if (p.base.toLowerCase() === 'index') byPath.set(keyOf([...p.folders, '']), name);
		byPath.set(keyOf([...p.folders, p.base]), name);
		const base = p.base.toLowerCase();
		byBase.set(base, [...(byBase.get(base) ?? []), name]);
	});
	const at = (parts: readonly string[]): string | undefined =>
		byPath.get(keyOf(parts)) ?? byPath.get(keyOf([...parts, '']));
	const resolved = (source: string, from: Place): string | undefined => {
		const plain = source.replace(EXTENSION, '');
		if (ROOT.test(source)) {
			const parts = partsOf(plain.replace(ROOT, ''));
			return at(parts) ?? at(parts.slice(1)) ?? at(['src', ...parts]);
		}
		if (!source.startsWith('.')) return source.includes('/') ? at(partsOf(plain)) : undefined;
		const own = partsOf([...from.folders, source].join('/'));
		const found =
			at(own.map((p, i) => (i === own.length - 1 ? p.replace(EXTENSION, '') : p))) ?? at(own);
		if (found !== undefined) return found;
		// Files given without their folders are found by name.
		const named = byBase.get((partsOf(plain).at(-1) ?? '').toLowerCase());
		return named?.length === 1 ? named[0] : undefined;
	};
	places.forEach((place, i) => {
		const { file } = place;
		if (!place.handwritten) return;
		const name = names[i] as string;
		if (name !== place.base || place.folders.length)
			file.fileName = `${name}${EXTENSION.exec(file.fileName)?.[0] ?? '.ts'}`;
		const { program } = file.source;
		if (!program) return;
		const named = (s: B.Node | null | undefined): B.StringLiteral | null => {
			if (s?.type !== 'StringLiteral' || isHelpersSource(s.value, helpersModule)) return null;
			const module = resolved(s.value, place);
			if (module === undefined) return null;
			return { type: 'StringLiteral', value: `./${module}`, loc: s.loc ?? null } as B.StringLiteral;
		};
		rewrite(program, (n) => {
			if (
				/^(?:Import|ExportAll|ExportNamed)Declaration$/.test(n.type) ||
				n.type === 'ImportExpression'
			) {
				const d = n as B.ImportDeclaration;
				d.source = named(d.source) ?? d.source;
			} else if (n.type === 'TSImportType') n.argument = named(n.argument) ?? n.argument;
			else if (n.type === 'TSExternalModuleReference')
				n.expression = named(n.expression) ?? n.expression;
			else if (
				n.type === 'CallExpression' &&
				n.arguments.length === 1 &&
				(n.callee.type === 'Import' ||
					(n.callee.type === 'Identifier' && n.callee.name === 'require'))
			)
				n.arguments = [named(n.arguments[0]) ?? (n.arguments[0] as B.Expression)];
			return undefined;
		});
	});
}
