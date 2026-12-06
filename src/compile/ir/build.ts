// Small constructors for IR nodes, so lowering code reads like the JavaScript it produces.
import type { BinaryOp, JsExpr, JsFunction, JsId, JsLiteral, JsStmt, UnaryOp } from './nodes';

const INTERNAL = /^\$[A-Za-z0-9]*$/;

/** A fixed internal identifier (`$`, `$c`, `$pc`): must start with `$`. */
export function internal(name: string): JsId {
	if (!INTERNAL.test(name)) throw new Error(`Not an internal identifier: ${name}`);
	return { k: 'id', name };
}

export const lit = (value: JsLiteral): JsExpr => ({ k: 'lit', value });
export const rt = (member: string): JsExpr => ({ k: 'rt', member });
export const prop = (object: JsExpr, name: string): Extract<JsExpr, { k: 'prop' }> => ({
	k: 'prop',
	object,
	prop: name,
});
export const call = (callee: JsExpr, ...args: JsExpr[]): JsExpr => ({ k: 'call', callee, args });
/** `$.member(args)`. */
export const rtCall = (member: string, ...args: JsExpr[]): JsExpr => call(rt(member), ...args);
/** `object.method(args)`. */
export const method = (object: JsExpr, name: string, ...args: JsExpr[]): JsExpr =>
	call(prop(object, name), ...args);
export const bin = (op: BinaryOp, left: JsExpr, right: JsExpr): JsExpr => ({
	k: 'bin',
	op,
	left,
	right,
});
export const unary = (op: UnaryOp, operand: JsExpr): JsExpr => ({ k: 'unary', op, operand });
export const not = (operand: JsExpr): JsExpr => unary('!', operand);
export const cond = (test: JsExpr, then: JsExpr, otherwise: JsExpr): JsExpr => ({
	k: 'cond',
	test,
	then,
	else: otherwise,
});
export const assign = (target: JsId | Extract<JsExpr, { k: 'prop' }>, value: JsExpr): JsExpr => ({
	k: 'assign',
	target,
	value,
});
export const array = (items: readonly JsExpr[]): JsExpr => ({ k: 'array', items });
export const seq = (...items: JsExpr[]): JsExpr => ({ k: 'seq', items });
export const awaitExpr = (operand: JsExpr): JsExpr => ({ k: 'await', operand });
export const arrow = (
	params: readonly JsId[],
	body: JsExpr | readonly JsStmt[],
	async = false,
): JsExpr => ({
	k: 'arrow',
	params,
	body,
	async,
});

export const exprStmt = (expr: JsExpr): JsStmt => ({ k: 'expr', expr });
export const letStmt = (id: JsId, init: JsExpr | null = null): JsStmt => ({
	k: 'let',
	kind: 'let',
	id,
	init,
});
export const constStmt = (id: JsId, init: JsExpr): JsStmt => ({
	k: 'let',
	kind: 'const',
	id,
	init,
});
export const ifStmt = (
	test: JsExpr,
	then: readonly JsStmt[],
	otherwise: readonly JsStmt[] | null = null,
): JsStmt => ({ k: 'if', test, then, else: otherwise });
export const whileStmt = (
	test: JsExpr,
	body: readonly JsStmt[],
	label: JsId | null = null,
): JsStmt => ({
	k: 'while',
	label,
	test,
	body,
});
export const breakStmt = (label: JsId | null = null): JsStmt => ({ k: 'break', label });
export const continueStmt = (label: JsId | null = null): JsStmt => ({ k: 'continue', label });
export const returnStmt = (value: JsExpr | null = null): JsStmt => ({ k: 'return', value });
export const throwStmt = (value: JsExpr): JsStmt => ({ k: 'throw', value });
export const block = (body: readonly JsStmt[]): JsStmt => ({ k: 'block', body });
export const comment = (text: string): JsStmt => ({ k: 'comment', text });
export const functionStmt = (fn: JsFunction): JsStmt => ({ k: 'function', fn });
