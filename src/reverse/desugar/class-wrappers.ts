// `var Money = (function () { var fmt = ...; function Money(c) { ... } return Money; })();`, as
// classes were written before JavaScript had them, and as compilers wrote them: the function runs
// once, where the file does. What it holds stands in the file itself, under names of its own, and
// the class has the name of the variable.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { declared, type HandFile } from './files';
import { usesThis } from './object-members';
import { find, id, isFunction, rewrite, variable } from './rewrite';
import { Bindings, patternNames, type Binding } from './steps/bindings';

type Written = B.FunctionExpression | B.ArrowFunctionExpression;

const isWritten = (n: B.Node): n is Written =>
	(n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') &&
	!n.async &&
	!n.generator &&
	n.body.type === 'BlockStatement';

interface Wrapped {
	readonly name: B.Identifier;
	readonly f: Written;
	readonly args: readonly B.Node[];
}

/** `P` and the function of `var P = (function () { ... })();`. */
function wrapped(s: B.Statement): Wrapped | null {
	const d = declared(s);
	const [v, more] = d.type === 'VariableDeclaration' ? d.declarations : [];
	if (!v?.init || more || v.id.type !== 'Identifier') return null;
	const call = plain(v.init);
	const f = call.type === 'CallExpression' ? plain(call.callee) : null;
	if (call.type !== 'CallExpression' || !f || !isWritten(f)) return null;
	return { name: v.id, f, args: call.arguments };
}

/** Statements that leave or say something of the function itself. */
const isOwn = (n: B.Node): boolean =>
	n.type === 'ReturnStatement' ||
	n.type === 'ThisExpression' ||
	(n.type === 'Identifier' && n.name === 'arguments');

/** `return class { ... };`: a declaration with the name of the variable, and its name. */
function named(body: B.Statement[], name: string): void {
	const last = body.at(-1);
	const e = last?.type === 'ReturnStatement' && last.argument ? plain(last.argument) : null;
	if (last?.type !== 'ReturnStatement' || e?.type !== 'ClassExpression' || e.id) return;
	const made = { ...e, type: 'ClassDeclaration', id: id(name) } as unknown as B.ClassDeclaration;
	body.splice(-1, 1, made, { ...last, argument: id(name) });
}

/** The class or the constructor that the function gives back by its name. */
function givenBack(body: readonly B.Statement[], names: Bindings): Binding | null {
	const last = body.at(-1);
	const e = last?.type === 'ReturnStatement' && last.argument ? plain(last.argument) : null;
	const b = e?.type === 'Identifier' ? names.of(e) : undefined;
	if (!b || b.uses.some((u) => u.write)) return null;
	const at = b.node.type === 'VariableDeclarator' ? b.node.init : b.node;
	if (!at || !body.some((s) => s === b.node || find(s, (n): n is B.Node => n === b.node).length))
		return null;
	if (/^Class/.test(at.type)) return b;
	if (at.type !== 'FunctionDeclaration' && at.type !== 'FunctionExpression') return null;
	const isMade = b.uses.some(
		({ parent: p }) =>
			p.type === 'NewExpression' ||
			(p.type === 'MemberExpression' &&
				p.property.type === 'Identifier' &&
				p.property.name === 'prototype'),
	);
	return isMade || usesThis(at.body) ? b : null;
}

export function rename(b: Binding, to: string): void {
	const ids = new Set<B.Node>(b.uses.map((u) => u.id));
	const { node } = b;
	const own = node.type === 'VariableDeclarator' ? patternNames(node.id) : [];
	for (const n of own) if (n.name === b.name) ids.add(n);
	if ('id' in node && node.id?.type === 'Identifier') ids.add(node.id);
	for (const n of ids) (n as B.Identifier).name = to;
}

/** The statements of the function as those of the file; null when they mean something else there. */
function opened(
	{ name, f, args }: Wrapped,
	program: B.Program,
	names: NameAllocator,
): B.Statement[] | null {
	const { body } = f.body as B.BlockStatement;
	named(body, name.name);
	const all = new Bindings(program);
	const made = givenBack(body, all);
	const target = all.of(name);
	if (!made || !target || target.uses.some((u) => u.write)) return null;
	const inner = body.slice(0, -1);
	const file = { type: 'File', body: inner } as unknown as B.Node;
	if (leaves(file)) return null;
	// `(function (Base) { ... })(Base)`: a name for what the file has.
	for (const [i, p] of f.params.entries()) {
		const given = args[i];
		const b = all.of(p);
		if (p.type !== 'Identifier' || given?.type !== 'Identifier' || !b) return null;
		const from = all.of(given);
		if (!from || from.fn || [...b.uses, ...from.uses].some((u) => u.write)) return null;
		if (p.name !== given.name) rename(b, given.name);
	}
	const own = [...all.all()].filter((b) => b !== made && b.fn === f && b.kind !== 'parameter');
	apart(own, f, program, names);
	if (made.name !== name.name) rename(made, name.name);
	return inner;
}

/** Gives what a function declares other names where the rest of the file has them as well. */
function apart(own: readonly Binding[], f: B.Node, program: B.Program, names: NameAllocator): void {
	const inside = new Set<B.Node>(find(f, (n): n is B.Node => n.type === 'Identifier'));
	const taken = new Set(
		find(program, (n): n is B.Identifier => n.type === 'Identifier' && !inside.has(n)).map(
			(n) => n.name,
		),
	);
	for (const b of own) if (taken.has(b.name)) rename(b, names.fresh(b.name));
}

/** Whether statements of a function have a `return`, a `this` or the `arguments` of it. */
function leaves(file: B.Node): boolean {
	const isPlain = (n: B.Node): boolean => !isFunction(n) || n.type === 'ArrowFunctionExpression';
	return find(file, (n): n is B.Node => isOwn(n), isPlain).some((n) => !isInArrow(file, n));
}

/**
 * `const shop = (() => { const rate = 2; class Cart { ... rate ... } return { Cart, open }; })();`: a
 * class that uses what the function holds, which a class of the file can only find in the file.
 */
function openedModule(
	{ f, args }: Wrapped,
	s: B.Statement,
	program: B.Program,
	names: NameAllocator,
): B.Statement[] | null {
	const { body } = f.body as B.BlockStatement;
	const last = body.at(-1);
	if (last?.type !== 'ReturnStatement' || last.argument?.type !== 'ObjectExpression') return null;
	const inner = body.slice(0, -1);
	if (leaves({ type: 'File', body: inner } as unknown as B.Node)) return null;
	const given = f.params.map((p, i) => ({ p, value: args[i] }));
	if (given.some(({ p, value }) => p.type !== 'Identifier' || !value || !isValue(value)))
		return null;
	const all = [...new Bindings(program).all()];
	const own = all.filter((b) => b.fn === f);
	const isUsing = own.some((c) => {
		if (!isClassLike(c)) return false;
		const inside = new Set<B.Node>(find(c.node, (n): n is B.Node => n.type === 'Identifier'));
		return own.some((b) => !isClassLike(b) && b.uses.some((u) => inside.has(u.id)));
	});
	if (!isUsing) return null;
	apart(own, f, program, names);
	const d = declared(s) as B.VariableDeclaration;
	(d.declarations[0] as B.VariableDeclarator).init = last.argument;
	const params = given.map(({ p, value }) =>
		variable('let', (p as B.Identifier).name, value as B.Expression),
	);
	return [...params, ...inner, s];
}

const isValue = (n: B.Node): boolean =>
	n.type !== 'SpreadElement' && n.type !== 'ArgumentPlaceholder';

const isClassLike = ({ node, uses }: Binding): boolean =>
	node.type === 'ClassDeclaration' ||
	(node.type === 'FunctionDeclaration' &&
		(usesThis(node.body) || uses.some((u) => u.parent.type === 'NewExpression')));

/** Whether a `return` or a `this` is in an arrow, which has its own `return`. */
const isInArrow = (root: B.Node, at: B.Node): boolean =>
	at.type === 'ReturnStatement' &&
	find(root, (n): n is B.ArrowFunctionExpression => n.type === 'ArrowFunctionExpression').some(
		(a) => find(a, (n): n is B.Node => n === at).length > 0,
	);

/** `{ P }` where `P` has another name now: the key keeps its own. */
export function ownKeys(program: B.Program): void {
	rewrite(program, (n) => {
		if (n.type !== 'ObjectProperty' || !n.shorthand) return;
		if (n.key.type !== 'Identifier' || n.value.type !== 'Identifier') return;
		if (n.key.name !== n.value.name) n.shorthand = false;
	});
}

export function classWrappers(files: readonly HandFile[], names: NameAllocator): void {
	for (const { program } of files)
		for (let guard = 0; guard < 200; guard++) {
			let isOpened = false;
			program.body = program.body.flatMap((s) => {
				const at = isOpened ? null : wrapped(s);
				const whole = at && opened(at, program, names);
				const inner = whole ?? (at && openedModule(at, s, program, names));
				if (!at || !inner) return [s];
				isOpened = true;
				if (!whole || s.type !== 'ExportNamedDeclaration') return inner;
				// The class is what the file exports.
				return inner.map((x) => {
					const isMade =
						((x.type === 'ClassDeclaration' || x.type === 'FunctionDeclaration') &&
							x.id?.name === at.name.name) ||
						(x.type === 'VariableDeclaration' &&
							x.declarations.some((v) => patternNames(v.id).some((n) => n.name === at.name.name)));
					return isMade ? ({ ...s, declaration: x } as B.Statement) : x;
				});
			});
			if (!isOpened) break;
			ownKeys(program);
		}
}
