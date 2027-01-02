// Functions whose `this` is what a call hands over: `handler.call(button, event)` of a function that
// says `this.label`. VBA has only the `Me` of a class, so the call leaves the object with the support
// module (`WithThis`), and the function takes it from there before it does anything else. And
// `list.forEach(function (x) { this.add(x); }, this)`, whose function stands where its `this` is.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { HandFile, Project } from './files';
import { functionTables, saysThis } from './function-tables';
import { ownNamesOf } from './globals';
import { lentMethods } from './lent-methods';
import { isMember, memberName } from './methods';
import {
	block,
	call,
	copyOf,
	find,
	id,
	isFunction,
	keyName,
	rewrite,
	typed,
	variable,
} from './rewrite';
import { Signature, type Signed } from './signatures';
import { patternNames } from './steps/bindings';
import { keyword, support } from './support-call';

type Plain = B.FunctionExpression | B.FunctionDeclaration;

const WALKS = /^(?:forEach|map|filter|some|every|find|findIndex|findLast|findLastIndex|flatMap)$/;

/** Where the `this` of a function is, the places that only hand it on apart. */
function selvesOf(f: B.Node): { all: B.ThisExpression[]; asks: boolean } {
	const all: B.ThisExpression[] = [];
	let asks = false;
	rewrite(f, (n, parent, key) => {
		if (isFunction(n) && n.type !== 'ArrowFunctionExpression') return false;
		if (n.type !== 'ThisExpression') return undefined;
		all.push(n);
		const c = key === 'arguments' && parent?.type === 'CallExpression' ? parent.callee : null;
		if (!isMember(c as B.Node) || !/^(?:call|apply|bind)$/.test(memberName(c as never) ?? ''))
			asks = true;
		return undefined;
	});
	return { all, asks };
}

function replace(f: Plain, all: readonly B.Node[], by: () => B.Node): void {
	const selves = new Set(all);
	rewrite(f.body, (n) => (selves.has(n) ? Object.assign(by(), { loc: n.loc }) : undefined));
}

/** `list.map(function (x) { return this.f(x); }, self)` without the last argument. */
function walked(file: HandFile): void {
	rewrite(file.program, (n) => {
		if (n.type !== 'CallExpression' || !isMember(n.callee) || n.arguments.length !== 2)
			return undefined;
		if (!WALKS.test(memberName(n.callee) ?? '')) return undefined;
		const [f, to] = n.arguments as [B.Node, B.Node];
		if (f.type !== 'FunctionExpression' || f.generator) return undefined;
		const { all } = selvesOf(f);
		if (to.type === 'Identifier') {
			const inner = find(f, (x): x is B.VariableDeclarator => x.type === 'VariableDeclarator');
			const own = [...f.params, ...inner.map((d) => d.id)].flatMap((p) => patternNames(p));
			if (own.some((p) => p.name === to.name)) return undefined;
			replace(f, all, () => id(to.name));
		} else if (to.type !== 'ThisExpression') return undefined;
		// (Its own name is gone: named-functions.ts has moved those that use it.)
		const { params, body, async, returnType } = f;
		const arrow = { type: 'ArrowFunctionExpression', params, body, async, returnType, loc: f.loc };
		n.arguments = [{ ...arrow, expression: false } as unknown as B.Expression];
		return undefined;
	});
}

/** Gives each such function its `this` as a variable; gives the functions. */
export function looseThis(project: Project): ReadonlySet<B.Node> {
	// (What a decorator gives back is a method, which the decorators' pass knows.)
	const isDecorator = (n: B.Node): n is B.Decorator => n.type === 'Decorator';
	if (project.files.some(({ program }) => find(program, isDecorator).length)) return new Set();
	const inTables = functionTables(project);
	const lent = lentMethods(project, saysThis);
	const tables = new Set([...inTables, ...lent.functions]);
	const found = new Map<Plain, { all: B.ThisExpression[]; asks: boolean }>();
	for (const file of project.files) {
		walked(file);
		rewrite(file.program, (n, parent, key) => {
			if (n.type !== 'FunctionExpression' && n.type !== 'FunctionDeclaration') return undefined;
			// What an object holds under a name is a method of it.
			const isMethod =
				!tables.has(n) &&
				((key === 'value' && !!parent && /Property$/.test(parent.type)) ||
					(key === 'right' && parent?.type === 'AssignmentExpression' && isMember(parent.left)));
			const selves = isMethod ? null : selvesOf(n);
			if (selves?.all.length) found.set(n, selves);
			return undefined;
		});
	}
	if (![...found.values()].some((s) => s.asks)) return new Set();
	for (const [f, { all }] of found) {
		const name = project.names.fresh('receiver');
		replace(f, all, () => id(name));
		const [first] = f.params;
		const isSaid = first?.type === 'Identifier' && first.name === 'this';
		const said = isSaid ? first.typeAnnotation : null;
		if (isSaid) f.params.shift();
		const t = said?.type === 'TSTypeAnnotation' ? said.typeAnnotation : keyword('Any');
		const taken = variable('const', name, support('ThisTaken', [], t));
		const target = (taken.declarations[0] as B.VariableDeclarator).id as B.Identifier;
		if (said) target.typeAnnotation = typed(t);
		f.body.body.unshift(taken);
	}
	const kept = new Set([...keptIn(project), ...lent.names]);
	for (const file of project.files) heldCalls(file, kept);
	return new Set(found.keys());
}

/**
 * The fields that keep a function which something else gave them: `this.fn = fn`. What is written in
 * its place is a method, and so is what a class or an object has under the same name.
 */
function keptIn(project: Project): ReadonlySet<string> {
	const kept = new Set<string>();
	const methods = new Set<string>();
	const say = (name: string | null, value: B.Node | null | undefined): void => {
		const v = value ? plain(value) : null;
		if (name === null || !v) return;
		if (isFunction(v)) methods.add(name);
		else if (!/Literal$|^(?:Object|Array|New|Call)Expression$/.test(v.type)) kept.add(name);
	};
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (n.type === 'AssignmentExpression' && isMember(n.left)) say(memberName(n.left), n.right);
			else if (n.type === 'ClassProperty' || n.type === 'ObjectProperty') say(keyName(n), n.value);
			else if (/^(?:Class|Object)Method$|^TS(?:Method|DeclareMethod)/.test(n.type))
				methods.add(keyName(n) ?? '');
			return undefined;
		});
	for (const name of methods) kept.delete(name);
	return kept;
}

/** `this.fn(x)` of such a field: the object that has it is the `this` of the function. */
function heldCalls(file: HandFile, kept: ReadonlySet<string>): void {
	const own = ownNamesOf(file);
	const made = new Set<B.Node>();
	rewrite(file.program, (n) => {
		if (n.type !== 'CallExpression' || made.has(n) || !isMember(n.callee)) return undefined;
		const { object } = n.callee;
		const name = memberName(n.callee);
		if (n.callee.computed || !name || !kept.has(name)) return undefined;
		if (object.type === 'Super' || hasCall(object)) return undefined;
		// (`console.log` is none, whatever field is called `log`.)
		if (object.type === 'Identifier' && !own.has(object.name)) return undefined;
		const to = copyOf(object) as B.Expression;
		const on = calledOn(n.callee, to, n.arguments as B.Expression[]);
		made.add(on);
		return Object.assign(on, { loc: n.loc });
	});
}

const hasCall = (n: B.Node): boolean =>
	find(n, (x): x is B.Node => /^(?:Optional)?(?:Call|New)Expression$/.test(x.type)).length > 0;

/** `f.call(to, ...args)` of a function that may ask for its `this`. */
export function calledOn(f: B.Expression, to: B.Expression, args: B.Expression[]): B.Expression {
	const last = args.at(-1) as B.Node | undefined;
	if (!last || !args.some(hasCall)) return call(support('WithThis', [f, to]), args);
	// What the arguments call may take the object: it is left after them.
	const left = (n: B.Node): B.Expression => support('GivenThis', [n, to]);
	const given =
		last.type === 'SpreadElement'
			? ({ ...last, argument: left(last.argument) } as B.Node as B.Expression)
			: left(last);
	return call(f, [...args.slice(0, -1), given]);
}

/** `f.bind(to, ...args)`: both are names that stay what they are. */
export function boundTo(
	project: Project,
	signed: (Signed & B.Node) | Signed | null,
	f: B.Expression,
	to: B.Expression,
	args: B.Expression[],
): B.Expression {
	const on = support('WithThis', [f, to]);
	if (signed) return new Signature(project, signed).forward(on, args);
	const rest = project.names.fresh('given');
	const spread = { type: 'SpreadElement', argument: id(rest) } as B.Node as B.Expression;
	return {
		type: 'ArrowFunctionExpression',
		params: [{ type: 'RestElement', argument: id(rest) }],
		body: block([
			{ type: 'ReturnStatement', argument: call(on, [...args, spread]) } as B.ReturnStatement,
		]),
		expression: false,
		async: false,
	} as unknown as B.Expression;
}
