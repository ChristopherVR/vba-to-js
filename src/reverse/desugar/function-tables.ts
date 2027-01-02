// `static ops = { push(v) { this.stack.push(v); } }` and `const f = Vm.ops[op]; f.call(vm, 1)`: an
// object that only keeps functions, each called with a `this` of another class. No class stands for
// the object then: its methods become functions, which take their `this` from the call
// (loose-this.ts).
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { isMember, memberName } from './methods';
import { find, isFunction, keyName, rewrite } from './rewrite';

/** Whether a function says `this` outside of the functions in it. */
function saysThis(f: B.Node): boolean {
	let out = false;
	rewrite(f, (n) => {
		if (n !== f && isFunction(n) && n.type !== 'ArrowFunctionExpression') return false;
		out ||= n.type === 'ThisExpression';
		return undefined;
	});
	return out;
}

/** An object whose every property is a function, one of them with a `this`. */
function isTable(o: B.ObjectExpression): boolean {
	const all = o.properties.map((p) =>
		p.type === 'ObjectMethod' && p.kind === 'method' && !p.generator
			? p
			: p.type === 'ObjectProperty' && isFunction(p.value)
				? p.value
				: null,
	);
	return all.every((f) => f !== null) && all.some((f) => !!f && saysThis(f));
}

/** Writes the methods of such objects as functions; gives those that say `this`. */
export function functionTables(project: Project): ReadonlySet<B.Node> {
	const tables = new Map<string, B.ObjectExpression | null>();
	const homes = new Set<B.Node>();
	const read = new Set<B.Node>();
	const called = new Set<B.Node>();
	let borrows = false;
	const all = project.files.flatMap(({ program }) => find(program, (_): _ is B.Node => true));
	for (const n of all) {
		const isVariable = n.type === 'VariableDeclarator' && n.id.type === 'Identifier';
		const isField = n.type === 'ClassProperty' && !!n.static;
		if (isVariable || isField) {
			const name = isVariable ? (n.id as B.Identifier).name : keyName(n);
			const value = (isVariable ? n.init : (n as B.ClassProperty).value) as B.Node | null;
			const o = value ? plain(value) : null;
			homes.add(isVariable ? n.id : (n as B.ClassProperty).key);
			if (name !== null)
				tables.set(
					name,
					!tables.has(name) && o?.type === 'ObjectExpression' && isTable(o) ? o : null,
				);
		}
		if (
			(n.type === 'CallExpression' || n.type === 'OptionalCallExpression') &&
			isMember(n.callee)
		) {
			called.add(n.callee);
			borrows ||= /^(?:call|apply|bind)$/.test(memberName(n.callee) ?? '');
		}
		if (n.type === 'AssignmentExpression' && isMember(n.left)) called.add(n.left);
	}
	if (!borrows || ![...tables.values()].some((o) => o)) return new Set();
	for (const n of all) if (isMember(n) && !called.has(n)) read.add(n.object);
	// Every use of the object reads a function of it: nothing calls one on the object itself.
	for (const { program } of project.files)
		rewrite(program, (n, parent, key) => {
			if (!parent || homes.has(n) || read.has(n)) return;
			if (/^(?:Im|Ex)port/.test(parent.type)) return;
			if (isMember(n)) tables.delete(memberName(n) ?? '');
			else if (n.type === 'Identifier') {
				const isKey = key === 'property' || key === 'key';
				if (!isKey || (parent as { computed?: boolean }).computed) tables.delete(n.name);
			}
		});
	const out = new Set<B.Node>();
	for (const o of tables.values())
		for (const p of o?.properties ?? []) {
			if (p.type === 'ObjectMethod') {
				const { params, body, async, returnType, loc } = p;
				const f = { type: 'FunctionExpression', id: null, params, body, async, returnType, loc };
				Object.assign(p, { type: 'ObjectProperty', value: f, shorthand: false });
				for (const key of ['params', 'body', 'kind', 'method']) Reflect.deleteProperty(p, key);
			}
			out.add((p as unknown as B.ObjectProperty).value);
		}
	return out;
}
