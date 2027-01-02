// How older programs make an object of a class that a parameter is, with any number of arguments:
//
//   var o = Object.create(C.prototype);
//   C.apply(o, args);                      var o = new C(...args);
//   return o;
//
// A constructor that gives something back is asked for it: `var r = C.apply(o, args); return r || o;`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf, ofPrototype } from './constructor-bodies';
import { ofObject } from './prototype-forms';
import { find, id } from './rewrite';

interface Made {
	readonly at: B.VariableDeclarator;
	readonly name: string;
	readonly of: string;
	/** How many statements say it. */
	readonly taken: number;
}

/** `var o = Object.create(C.prototype);`, `var o = {}; Object.setPrototypeOf(o, C.prototype);`. */
function madeAt(body: readonly B.Statement[], i: number): Made | null {
	const s = body[i];
	const at = s?.type === 'VariableDeclaration' ? s.declarations.at(-1) : undefined;
	const name = at && nameOf(at.id);
	if (!at?.init || !name) return null;
	const create = ofObject(at.init, 'create')?.arguments;
	const of = create?.length === 1 ? ofPrototype(create[0]) : null;
	if (of) return { at, name, of, taken: 1 };
	const own = plain(at.init);
	const next = body[i + 1];
	if (own.type !== 'ObjectExpression' || own.properties.length) return null;
	const e = next?.type === 'ExpressionStatement' ? plain(next.expression) : null;
	const [to, from] = ofObject(e, 'setPrototypeOf')?.arguments ?? [];
	const base = ofPrototype(from);
	if (base && nameOf(to) === name) return { at, name, of: base, taken: 2 };
	// `o.__proto__ = C.prototype;`
	const isProto =
		e?.type === 'AssignmentExpression' &&
		isMember(e.left) &&
		memberName(e.left) === '__proto__' &&
		nameOf(e.left.object) === name;
	const proto = isProto ? ofPrototype(e.right) : null;
	return proto ? { at, name, of: proto, taken: 2 } : null;
}

/** The arguments of `C.apply(o, args)` and `C.call(o, a, b)`. */
function givenIn(e: B.Node, { of, name }: Made): B.CallExpression['arguments'] | null {
	const c = plain(e);
	if (c.type !== 'CallExpression' || !isMember(c.callee) || nameOf(c.callee.object) !== of)
		return null;
	const [to, ...args] = c.arguments;
	if (nameOf(to) !== name) return null;
	const how = memberName(c.callee);
	if (how === 'call') return args;
	if (how !== 'apply' || args.length > 1) return null;
	return args.map((a) => ({ type: 'SpreadElement', argument: a }) as B.Node as B.SpreadElement);
}

/** Whether `return r instanceof Object ? r : o;` and the like ask only for what `new` gives. */
function isResult(s: B.Statement | undefined, result: string, name: string): boolean {
	if (s?.type !== 'ReturnStatement' || !s.argument) return false;
	const e = plain(s.argument);
	const last = e.type === 'ConditionalExpression' ? e.alternate : 'right' in e ? e.right : null;
	const first = e.type === 'ConditionalExpression' ? e.consequent : null;
	if (!last || nameOf(last as B.Node) !== name || (first && nameOf(first) !== result)) return false;
	const names = find(s, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name);
	return names.every((n) => n === result || n === name || n === 'Object');
}

export function madeByHand(program: B.Program): void {
	const isBlock = (n: B.Node): n is B.BlockStatement => n.type === 'BlockStatement';
	for (const b of find(program, isBlock)) {
		// (`var o = Object.create(C.prototype), r = C.apply(o, args);`)
		b.body = b.body.flatMap((s) =>
			s.type === 'VariableDeclaration' &&
			s.declarations.length > 1 &&
			s.declarations.some((d) => ofPrototype(ofObject(d.init, 'create')?.arguments[0]))
				? s.declarations.map((d) => ({ ...s, declarations: [d] }))
				: [s],
		);
		inBody(b.body);
	}
}

function inBody(body: B.Statement[]): void {
	for (let i = 0; i < body.length; i++) {
		const made = madeAt(body, i);
		const next = made ? body[i + made.taken] : undefined;
		if (!made || !next) continue;
		const [v, other] = next.type === 'VariableDeclaration' ? next.declarations : [];
		const e = next.type === 'ExpressionStatement' ? next.expression : other ? null : v?.init;
		const args = e ? givenIn(e, made) : null;
		if (!args) continue;
		const result = v && nameOf(v.id);
		const after = body[i + made.taken + 1];
		if (v && (!result || !isResult(after, result, made.name))) continue;
		made.at.init = {
			...{ type: 'NewExpression', callee: id(made.of), arguments: args, loc: next.loc },
		} as unknown as B.Expression;
		if (v && after?.type === 'ReturnStatement') after.argument = id(made.name);
		body.splice(i + 1, made.taken);
	}
}
