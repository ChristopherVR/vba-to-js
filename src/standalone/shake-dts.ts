// Tree-shaking of a bundled declaration file (`.d.ts` whose top level is declarations and export
// lists), to the same export list as the JavaScript it describes: keeps the declarations the
// requested names reach through every name they mention, and exports just those names. Like
// `shake`, a mention counts wherever a name appears, so it may keep a little more, never less.
import { parse } from '@babel/parser';
import type * as B from '@babel/types';

/** At most this many AST nodes are visited per declaration (the bundle is trusted, but bounded). */
const MAX_NODES = 5_000_000;

interface Unit {
	readonly node: B.Statement;
	readonly declares: readonly string[];
	readonly mentions: ReadonlySet<string>;
}

function mentionsOf(node: B.Node): Set<string> {
	const names = new Set<string>();
	const stack: unknown[] = [node];
	let budget = MAX_NODES;
	while (stack.length > 0) {
		if (budget-- <= 0) throw new Error('Declarations too large to tree-shake');
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as Record<string, unknown>;
		if (o.type === 'Identifier') names.add(o.name as string);
		for (const [key, value] of Object.entries(o)) {
			if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments') continue;
			if (value && typeof value === 'object') stack.push(value);
		}
	}
	return names;
}

/** The declaration a statement holds (`export declare function f` holds `declare function f`). */
const inner = (s: B.Statement): B.Node =>
	s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;

function declaredBy(n: B.Node): string[] {
	switch (n.type) {
		case 'TSDeclareFunction':
		case 'FunctionDeclaration':
		case 'ClassDeclaration':
		case 'TSInterfaceDeclaration':
		case 'TSTypeAliasDeclaration':
		case 'TSEnumDeclaration':
			return n.id ? [n.id.name] : [];
		case 'TSModuleDeclaration':
			return n.id.type === 'Identifier' ? [n.id.name] : [];
		case 'VariableDeclaration':
			return n.declarations.flatMap((d) => (d.id.type === 'Identifier' ? [d.id.name] : []));
		default:
			return [];
	}
}

const nameOf = (n: B.Identifier | B.StringLiteral): string =>
	n.type === 'Identifier' ? n.name : n.value;

/**
 * The declarations `wanted` names need, exported under those names; names the file does not
 * export are left out. Comments before a kept declaration are kept with it.
 */
export function shakeDeclarations(source: string, wanted: Iterable<string>): string {
	const file = parse(source, { sourceType: 'module', plugins: [['typescript', { dts: true }]] });
	const exported = new Map<string, string>();
	const units: Unit[] = [];
	for (const s of file.program.body) {
		if (s.type === 'ExportNamedDeclaration' && !s.declaration) {
			for (const spec of s.specifiers)
				if (spec.type === 'ExportSpecifier') exported.set(nameOf(spec.exported), spec.local.name);
			continue;
		}
		const declares = declaredBy(inner(s));
		if (s.type === 'ExportNamedDeclaration') for (const d of declares) exported.set(d, d);
		units.push({ node: s, declares, mentions: mentionsOf(inner(s)) });
	}
	const declaring = new Map<string, Unit[]>();
	for (const u of units)
		for (const name of u.declares) declaring.set(name, [...(declaring.get(name) ?? []), u]);
	const kept = new Set<Unit>();
	const queue: Unit[] = [];
	const need = (name: string): void => {
		for (const u of declaring.get(name) ?? []) {
			if (kept.has(u)) continue;
			kept.add(u);
			queue.push(u);
		}
	};
	const names = new Map<string, string>();
	for (const name of new Set(wanted)) {
		const local = exported.get(name);
		if (local === undefined) continue;
		names.set(name, local);
		need(local);
	}
	while (queue.length > 0) for (const m of (queue.pop() as Unit).mentions) need(m);
	const text = (u: Unit): string => {
		const node = u.node;
		const start = Math.min(
			node.start ?? 0,
			...(node.leadingComments ?? []).map((c) => c.start ?? 0),
		);
		// `export declare function f` loses its `export`: the list at the end exports what is kept.
		const body = source.slice(start, node.end ?? 0);
		return node.type === 'ExportNamedDeclaration'
			? body.replace(/\bexport (?=declare |type |interface |class )/, '')
			: body;
	};
	const list = [...names]
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([name, local]) => (name === local ? name : `${local} as ${name}`));
	const body = units.filter((u) => kept.has(u)).map(text);
	return `${body.join('\n')}\n\nexport { ${list.join(', ')} };\n`;
}
