// What a procedure is before it is written: its spec (the node, kind, name and what a closure
// adds), and the kind and result type a function's signature or body gives it. Kept apart from
// the writer so that the substitutes can ask for a procedure without importing the writer.
import type * as B from '@babel/types';
import type { ModuleContext, ProcedureContext, ProcedureKind } from './context';
import { returnsValue, type FunctionLike } from './function-shape';
import type { StatementWriter } from './statements';
import { VARIANT, heldArray, type VbaType } from './types';

/** A public Variant result is unboxed for JavaScript only at the function boundary. */
export function returnedValue(s: B.ReturnStatement, ctx: ModuleContext): B.Expression | null {
	const e = s.argument;
	if (
		e?.type === 'CallExpression' &&
		e.callee.type === 'Identifier' &&
		ctx.helpers.get(e.callee.name) === 'variantResult' &&
		e.arguments.length === 1
	) {
		const arg = e.arguments[0];
		if (arg && arg.type !== 'SpreadElement' && arg.type !== 'ArgumentPlaceholder') return arg;
	}
	return e ?? null;
}

/** A static local the translator hoisted out of its procedure (`Proc_x`). */
export interface StaticLocal {
	/** The hoisted TypeScript name (`Tick_n`). */
	readonly name: string;
	/** Its name in the procedure (`n`). */
	readonly vbaName: string;
	readonly type: B.TSType | null;
	/** Its initial value: a fixed array's bounds, a new object. */
	readonly init: B.Expression | null;
}

/** What the module writer knows about a procedure before it is written. */
export interface ProcedureSpec {
	readonly node: FunctionLike;
	readonly kind: ProcedureKind;
	readonly name: string;
	/** `Public`, `Private`, `Friend`, or '' for none. */
	readonly visibility: 'Public' | 'Private' | 'Friend' | '';
	/** Hoisted static locals: `let Proc_x` before a function, or a `Proc_x` field before a method. */
	readonly statics: readonly StaticLocal[];
	/** Parameters before the function's own (a closure's environment). */
	readonly leading?: readonly string[];
	/** Binds names before the parameters are read (a closure's captured variables). */
	readonly bind?: (proc: ProcedureContext) => void;
	/** The result type, when the spec knows it better than the annotation. */
	readonly resultType?: VbaType | null;
	/** Statements the body starts with (a class's field values). */
	readonly prologue?: (st: StatementWriter) => void;
}

/** The kind of procedure a function is, from its return type or its `return` statements. */
export function functionKind(node: FunctionLike, ctx: ModuleContext): ProcedureKind {
	const annotation = node.returnType?.type === 'TSTypeAnnotation' ? node.returnType : null;
	if (annotation) return ctx.program.typeOf(annotation.typeAnnotation) ? 'Function' : 'Sub';
	return returnsValue(node) ? 'Function' : 'Sub';
}

/** The type a function returns (Variant when it returns a value without saying which). */
export function resultTypeOf(node: FunctionLike, ctx: ModuleContext): VbaType | null {
	const annotation = node.returnType?.type === 'TSTypeAnnotation' ? node.returnType : null;
	const t = annotation ? ctx.program.typeOf(annotation.typeAnnotation) : null;
	if (t) return ctx.handwritten ? heldArray(t) : t;
	return annotation || !returnsValue(node) ? null : VARIANT;
}
