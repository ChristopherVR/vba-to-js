// Tree-shaking of an import-free ES module (a bundle whose top level is declarations): keeps the
// declarations the requested exports reach, through every name they mention, and the top-level
// statements that change a kept variable (`TABLE.set(...)`, a loop filling a cache). A mention is
// counted wherever a name appears, so the result may keep a little more than it needs, never less.
import { parse, type Node, type Program } from 'acorn';

/** One top-level statement: what it declares and which names it mentions. */
interface Unit {
	readonly node: Node;
	readonly declares: readonly string[];
	readonly variables: readonly string[];
	readonly mentions: ReadonlySet<string>;
}

/** At most this many AST nodes are visited per statement (bundles are trusted, but bounded). */
const MAX_NODES = 5_000_000;

/** The names an ESTree subtree mentions as identifiers. */
function mentionsOf(node: Node): Set<string> {
	const names = new Set<string>();
	const stack: unknown[] = [node];
	let budget = MAX_NODES;
	while (stack.length > 0) {
		if (budget-- <= 0) throw new Error('Module too large to tree-shake');
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as Record<string, unknown>;
		if (o.type === 'Identifier') names.add(o.name as string);
		for (const [key, value] of Object.entries(o)) {
			// `a.b` and `{ b: 1 }` do not mention `b`.
			if (key === 'property' && o.type === 'MemberExpression' && !o.computed) continue;
			if (
				key === 'key' &&
				(o.type === 'Property' ||
					o.type === 'MethodDefinition' ||
					o.type === 'PropertyDefinition') &&
				!o.computed
			)
				continue;
			if (value && typeof value === 'object') stack.push(value);
		}
	}
	return names;
}

function unitOf(node: Node): Unit {
	const n = node as Node & {
		declarations?: { id: Node }[];
		id?: { name: string } | null;
		kind?: string;
	};
	let declares: string[] = [];
	let variables: string[] = [];
	if (node.type === 'VariableDeclaration') {
		variables = [...(n.declarations ?? []).flatMap((d) => [...mentionsOf(d.id)])];
		declares = variables;
	} else if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && n.id) {
		declares = [n.id.name];
		if (node.type === 'ClassDeclaration') variables = declares;
	}
	return { node, declares, variables, mentions: mentionsOf(node) };
}

/** The local name of each export of the module's `export { a as b }` list. */
function exportsOf(program: Program): Map<string, string> {
	const out = new Map<string, string>();
	for (const s of program.body) {
		if (s.type !== 'ExportNamedDeclaration' || s.declaration) continue;
		for (const spec of s.specifiers) {
			const exported =
				spec.exported.type === 'Identifier' ? spec.exported.name : String(spec.exported.value);
			const local = spec.local.type === 'Identifier' ? spec.local.name : String(spec.local.value);
			out.set(exported, local);
		}
	}
	return out;
}

const exportCache = new Map<string, ReadonlySet<string>>();

/** The names an import-free module exports (computed once per module text). */
export function exportedNames(source: string): ReadonlySet<string> {
	let names = exportCache.get(source);
	if (!names) {
		const program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
		names = new Set(exportsOf(program).keys());
		exportCache.set(source, names);
	}
	return names;
}

/**
 * The part of `source` that `wanted` exports need, as an ES module exporting just those names.
 * Throws for a name the module does not export.
 */
export function shake(source: string, wanted: Iterable<string>): string {
	const program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
	const exported = exportsOf(program);
	const units = program.body.filter((s) => !s.type.startsWith('Export')).map(unitOf);
	const declaring = new Map<string, Unit>();
	for (const u of units) for (const name of u.declares) declaring.set(name, u);

	const kept = new Set<Unit>();
	const keptVariables = new Set<string>();
	const queue: Unit[] = [];
	const need = (name: string): void => {
		const u = declaring.get(name);
		if (u && !kept.has(u)) {
			kept.add(u);
			queue.push(u);
		}
	};
	const specifiers: string[] = [];
	for (const name of new Set(wanted)) {
		const local = exported.get(name);
		if (local === undefined) throw new Error(`The bundle does not export ${name}`);
		need(local);
		specifiers.push(local === name ? name : `${local} as ${name}`);
	}
	// Statements that only act on declarations (`TABLE.set(...)`) are kept with what they change.
	const effects = units.filter((u) => u.declares.length === 0);
	for (;;) {
		while (queue.length > 0) {
			const u = queue.pop() as Unit;
			for (const v of u.variables) keptVariables.add(v);
			for (const name of u.mentions) need(name);
		}
		const more = effects.filter(
			(u) => !kept.has(u) && [...u.mentions].some((m) => keptVariables.has(m)),
		);
		if (more.length === 0) break;
		for (const u of more) {
			kept.add(u);
			queue.push(u);
		}
	}
	const body = units.filter((u) => kept.has(u)).map((u) => source.slice(u.node.start, u.node.end));
	return `${body.join('\n')}\n\nexport { ${specifiers.sort().join(', ')} };\n`;
}
