// `const groups = (xs) => xs.reduce((m, x) => m.set(...), new Map())` and
// `function count(xs) { const m = new Map(); ...; return m; }`: a function without a type that always
// gives a Map or a Set says so, since a Dictionary does not tell which of them, or an object, it is.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, id, isFunction, typed } from './rewrite';
import { Bindings } from './steps/bindings';
import { keyword } from './support-call';

const KINDS: Readonly<Record<string, number>> = { Map: 2, Set: 1 };

export function collectionResults(project: Project): void {
	const own = new Set(project.classes().map((c) => c.name));
	for (const { program } of project.files) {
		const open = find(program, isFunction).filter(
			(f) => !f.returnType && !f.async && !f.generator && !isConstructor(f),
		);
		if (!open.length) continue;
		const names = new Bindings(program);
		for (const f of open) {
			const kinds = new Set(given(f).map((e) => made(e, names)));
			const [kind] = kinds;
			if (kinds.size !== 1 || !kind || own.has(kind)) continue;
			f.returnType = typed(typeOf(kind));
		}
	}
}

const isConstructor = (f: B.Function): boolean =>
	(f.type === 'ClassMethod' || f.type === 'ObjectMethod') && f.kind !== 'method';

/** The values a function gives; one that is null stands for a way out without any. */
function given(f: B.Function): (B.Node | null)[] {
	if (f.body.type !== 'BlockStatement') return [f.body];
	return find(
		f.body,
		(r): r is B.ReturnStatement => r.type === 'ReturnStatement',
		(x) => !isFunction(x),
	).map((r) => r.argument ?? null);
}

/** `Map` or `Set` for a value that is surely one, made where it stands. */
function made(at: B.Node | null, names: Bindings): string | null {
	const e = at && plain(at);
	if (e?.type === 'NewExpression' && e.callee.type === 'Identifier')
		return Object.hasOwn(KINDS, e.callee.name) && !names.of(e.callee) && !e.typeParameters
			? e.callee.name
			: null;
	if (e?.type === 'CallExpression' && e.callee.type === 'MemberExpression') {
		const { object, property, computed } = e.callee;
		// (`new Map(m).set(key, value)` gives the Map.)
		if (!computed && property.type === 'Identifier' && /^(?:set|add)$/.test(property.name)) {
			const kind = made(object, names);
			return kind === (property.name === 'set' ? 'Map' : 'Set') ? kind : null;
		}
		const isReduce =
			!computed && property.type === 'Identifier' && /^reduce(?:Right)?$/.test(property.name);
		return isReduce && e.arguments.length === 2 ? made(e.arguments[1] ?? null, names) : null;
	}
	if (e?.type !== 'Identifier') return null;
	const b = names.of(e);
	const v = b?.node.type === 'VariableDeclarator' && b.uses.every((u) => !u.write) ? b.node : null;
	return v?.id.type === 'Identifier' && !v.id.typeAnnotation ? made(v.init ?? null, names) : null;
}

const typeOf = (kind: string): B.TSType =>
	({
		type: 'TSTypeReference',
		typeName: id(kind),
		typeParameters: {
			type: 'TSTypeParameterInstantiation',
			params: Array.from({ length: KINDS[kind] ?? 1 }, () => keyword('Any')),
		},
	}) as unknown as B.TSType;
