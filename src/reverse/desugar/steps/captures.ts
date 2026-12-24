// What a function that moves out of the one around it takes along: the variables it uses of that
// one. One that keeps its value is given by value; one that changes becomes an object that holds
// it, which both sides share.
import type * as B from '@babel/types';
import type { HandFile } from '../files';
import { find, id, isFunction, member, rewrite } from '../rewrite';
import type { Binding } from './bindings';
import { code, expression, statement } from './code';
import type { Model } from './model';

export interface Captures {
	readonly values: readonly Binding[];
	/** Those that change after the function that uses them is made. */
	readonly changing: readonly Binding[];
}

/** The variables of the functions around `root` that it uses, in the order of their use. */
export function capturesOf(model: Model, file: HandFile, root: B.Node): Captures {
	const inside = new Set(find(root, (n): n is B.Node => isFunction(n)));
	const names = model.scope(file);
	const used = new Set<Binding>();
	const own = (root as { id?: B.Node | null }).id;
	for (const n of find(root, (x): x is B.Identifier => x.type === 'Identifier')) {
		if (n === own) continue;
		const b = names.of(n);
		if (b?.fn && !inside.has(b.fn)) used.add(b);
	}
	const values = [...used];
	return { values, changing: values.filter((b) => changes(b) || sharedList(model, file, b)) };
}

/** Whether a variable gets another value than the one it is declared with. */
export const changes = (b: Binding): boolean =>
	b.uses.some(({ write, fns }) => write === 'body' || (write === 'header' && fns[0] !== b.fn));

const CHANGERS = new Set([
	...['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'],
]);

/** The uses of a variable that change the array it holds (`xs.push(1)`, `xs[0] = 1`). */
export const listChanges = (model: Model, file: HandFile, b: Binding): B.Identifier[] => {
	const { program } = file;
	const uses = new Set<B.Node>(b.uses.map((u) => u.id));
	const out: B.Identifier[] = [];
	const root = (e: B.Node): B.Node => {
		let at = e;
		while (at.type === 'MemberExpression' && at.computed) at = at.object;
		return at;
	};
	const add = (e: B.Node): void => {
		const at = root(e);
		if (uses.has(at)) out.push(at as B.Identifier);
	};
	if (!uses.size || !mayBeList(model.types.variable(file, b))) return out;
	rewrite(b.fn ?? program, (n) => {
		if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && n.left.computed)
			add(n.left);
		else if (n.type === 'UpdateExpression' && n.argument.type === 'MemberExpression')
			add(n.argument);
		else if (
			n.type === 'CallExpression' &&
			n.callee.type === 'MemberExpression' &&
			n.callee.property.type === 'Identifier' &&
			CHANGERS.has(n.callee.property.name)
		)
			add(n.callee.object);
	});
	return out;
};

export const mayBeList = (t: B.TSType): boolean =>
	t.type === 'TSArrayType' || t.type === 'TSAnyKeyword';

/** VBA copies an array where TypeScript shares it: one that changes is held by an object too. */
const sharedList = (model: Model, file: HandFile, b: Binding): boolean =>
	listChanges(model, file, b).length > 0;

/** Gives a variable that closures share an object to live in. Its name, or null when it cannot have one. */
export function hold(model: Model, file: HandFile, b: Binding): string | null {
	const { node, fn } = b;
	if (!fn || b.header) return null;
	const { cls, type } = holder(model, file, b);
	const name = model.project.names.fresh(`${b.name}Held`);
	model.held.add(name);
	const make = (value: B.Expression): B.Expression =>
		expression('new $cls($value)', { cls, value });
	if (b.kind === 'parameter') {
		const f = fn as B.Function;
		if (f.body.type !== 'BlockStatement') return null;
		f.body.body.unshift(statement('const $name = $made;', { name, made: make(id(b.name)) }));
	} else {
		if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier') return null;
		const empty =
			type === 'number' ? '0' : type === 'string' ? "''" : type === 'any[]' ? '[]' : 'undefined';
		node.init = make(node.init ?? expression(empty));
		node.id = id(name);
	}
	const uses = new Set<B.Node>(b.uses.map((u) => u.id));
	rewrite(file.program, (n) => {
		if (n.type === 'ObjectProperty' && n.shorthand && uses.has(n.value)) n.shorthand = false;
		return uses.has(n) ? member(id(name), 'value') : undefined;
	});
	model.changed();
	return name;
}

/** The class for a value of the variable's type, made when the first one needs it. */
function holder(model: Model, file: HandFile, b: Binding): { cls: string; type: string } {
	const t = model.types.variable(file, b).type;
	return holderClass(
		model,
		file,
		t === 'TSNumberKeyword'
			? 'number'
			: t === 'TSStringKeyword'
				? 'string'
				: t === 'TSArrayType'
					? 'any[]'
					: 'any',
	);
}

export function holderClass(
	model: Model,
	file: HandFile,
	type: 'number' | 'string' | 'any[]' | 'any',
): { cls: string; type: string } {
	const known = model.holders.get(type);
	if (known) return { cls: known, type };
	const base = { number: 'HeldNumber', string: 'HeldText', 'any[]': 'HeldList', any: 'HeldValue' }[
		type
	];
	const cls = model.project.names.fresh(base);
	model.holders.set(type, cls);
	file.program.body.push(
		...code(
			`class $cls { public value: ${type}; constructor(given: ${type}) { this.value = given; } }`,
			{
				cls,
			},
		),
	);
	return { cls, type };
}
