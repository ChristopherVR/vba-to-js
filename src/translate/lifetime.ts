// Which procedures count object references, and what they hold, in a project with a
// Class_Terminate. A procedure takes part when it holds, makes or drops an object, or calls one
// that does (its caller's statement then terminates what it left); the rest are written as in any
// other project. The helpers in `src/helpers/lifetime.ts` do the counting.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type BoundProgram,
	type StaticType,
} from 'vba-interpreter/semantic';
import { OWNED_FIELDS } from '../bridge/names';
import { call, exprStmt, id, str, type ClassMember, type Expr, type Stmt } from '../ts/ast';
import type { ModuleContext, ProcedureContext } from './context';
import type { ExpressionTranslator } from './expressions';

export function holdsObject(type: StaticType): boolean {
	return (
		type.kind === 'object' ||
		type.kind === 'variant' ||
		(type.kind === 'array' && holdsObject(type.element))
	);
}

/** The procedures of a project that count references (none without a Class_Terminate). */
export function countingProcedures(bound: BoundProgram): ReadonlySet<BoundProcedure> {
	const out = new Set<BoundProcedure>();
	const procs = [...bound.procedures()];
	for (const p of procs) if (touchesObjects(bound, p)) out.add(p);
	for (let changed = true; changed;) {
		changed = false;
		for (const p of procs) {
			if (out.has(p) || ![...p.facts.callees].some((c) => out.has(c))) continue;
			out.add(p);
			changed = true;
		}
	}
	return out;
}

function touchesObjects(bound: BoundProgram, p: BoundProcedure): boolean {
	const { facts } = p;
	if (
		facts.dynamic ||
		facts.implicitCalls ||
		facts.raisesEvents ||
		[...p.params, ...p.locals, ...p.statics].some((v) => holdsObject(v.type)) ||
		(p.result !== null && holdsObject(p.result.type)) ||
		p.withBlocks.some((w) => holdsObject(w.subjectType)) ||
		[...facts.library].some((e) => e.mayReturnObject)
	)
		return true;
	let found = false;
	const visit = (n: Expression | Statement): void => {
		if (found) return;
		if (n.kind === 'New') found = true;
		const b = bound.binding(n as Expression);
		if ((b?.kind === 'variable' || b?.kind === 'implicit') && holdsObject(b.symbol.type))
			found = true;
		forEachChild(n as never, visit as never);
	};
	forEachStatement(p.declaration.body, visit);
	return found;
}

/**
 * What a procedure holds while it runs, in the reverse of the order it gives them up: its ByVal
 * parameters, its result and its variables. A cell counts for itself; naming it here releases it.
 * Only once its body is translated (`complete`) is it known which undeclared names are variables.
 */
export function objectSlots(proc: ProcedureContext, complete = false): Expr[] | undefined {
	const bp = proc.procedure;
	if (!proc.ctx.facts.counting.has(bp)) return undefined;
	const slots: Expr[] = [];
	for (const p of bp.params)
		if (p.passing === 'ByVal' && !p.paramArray && holdsObject(p.type))
			slots.push(id(proc.localName(p)));
	if (proc.resultName && bp.result && holdsObject(bp.result.type)) slots.push(id(proc.resultName));
	for (const local of bp.locals) {
		if (local.scope !== 'local' || !holdsObject(local.type)) continue;
		// A name that only the host object answers for has no variable.
		if (
			complete &&
			local.implicit &&
			!proc.referenced.has(local) &&
			!proc.ctx.facts.cells.has(local)
		)
			continue;
		proc.hoisted.add(local);
		slots.push(id(proc.localName(local)));
	}
	return slots;
}

/** Wraps a procedure's statements: what it holds on entry, and what leaving or failing drops. */
export function countObjects(
	x: ExpressionTranslator,
	proc: ProcedureContext,
	slots: Expr[],
	block: Stmt[],
): Stmt[] {
	const error = proc.fresh('e');
	const read: Expr = { kind: 'arrow', params: [], body: { kind: 'array', items: slots } };
	const me = proc.ctx.isClass;
	return [
		exprStmt(
			call(
				x.helper('beginObjects'),
				me ? [slots.length ? read : id('undefined'), id('this')] : slots.length ? [read] : [],
			),
		),
		{
			kind: 'try',
			block,
			param: error,
			handler: [{ kind: 'throw', value: call(x.helper('failObjects'), [id(error)]) }],
			finalizer: [
				exprStmt(call(x.helper('finishObjects'), proc.resultName ? [id(proc.resultName)] : [])),
			],
		},
	];
}

/** The names of the variables of a module, and of its procedures' Static ones, for objects. */
function moduleVariables(ctx: ModuleContext, x: ExpressionTranslator): string[] {
	return [
		...ctx.module.variables.filter((v) => holdsObject(v.type)).map((v) => ctx.valueName(v.name)),
		...ctx.module.procedures.flatMap((p) =>
			p.statics.filter((v) => holdsObject(v.type)).map((v) => x.staticName(v, p)),
		),
	];
}

/** `moduleObjects(() => [cache]);`: the standard module's variables, looked at after statements. */
export function moduleObjects(ctx: ModuleContext, x: ExpressionTranslator): Stmt[] {
	if (!ctx.facts.terminators || ctx.isClass) return [];
	const held = moduleVariables(ctx, x);
	if (!held.length) return [];
	const read: Expr = {
		kind: 'arrow',
		params: [],
		body: { kind: 'array', items: held.map((name) => id(name)) },
	};
	return [{ kind: 'blank' }, exprStmt(call(x.helper('moduleObjects'), [read]))];
}

/** The last field of a class counts the references to the instance and those its fields hold. */
export function ownedFields(
	ctx: ModuleContext,
	x: ExpressionTranslator,
	fields: readonly ClassMember[],
): ClassMember[] {
	if (!ctx.facts.terminators) return [];
	const held = new Set(
		moduleVariables(ctx, x).flatMap((name) => [name, ctx.generated().hoisted(name, 'new')]),
	);
	const names = fields.flatMap((f) =>
		f.kind === 'field' && !f.static && held.has(f.name) ? [str(f.name)] : [],
	);
	return [
		{
			kind: 'field',
			name: OWNED_FIELDS,
			readonly: true,
			init: call(x.helper('ownObjects'), [id('this'), ...names]),
		},
	];
}
