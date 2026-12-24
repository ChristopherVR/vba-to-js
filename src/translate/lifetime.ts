// Which procedures count object references, and what they hold, in a project with a
// Class_Terminate. A procedure takes part when it holds, makes or drops an object, or calls one
// that does (its caller's statement then terminates what it left); the rest are written as in any
// other project. The helpers in `src/helpers/lifetime.ts` do the counting.
import type { Expression, ForEachStatement, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundModule,
	type BoundProcedure,
	type BoundProgram,
	type StaticType,
} from 'vba-interpreter/semantic';
import { OWNED_FIELDS } from '../bridge/names';
import { releaseOrder } from '../order/release';
import { call, exprStmt, id, lit, str, type ClassMember, type Expr, type Stmt } from '../ts/ast';
import type { ModuleContext, ProcedureContext } from './context';
import type { ExpressionTranslator } from './expressions';

export function holdsObject(type: StaticType): boolean {
	return (
		type.kind === 'object' ||
		type.kind === 'variant' ||
		(type.kind === 'array' && holdsObject(type.element)) ||
		(type.kind === 'udt' && type.udt.fields.some((f) => holdsObject(f.type)))
	);
}

/** Whether a module's instances run a Class_Terminate, or a UserForm_Terminate. */
export const terminates = (m: BoundModule): boolean =>
	m.perInstance && m.groups.has(m.kind === 'form' ? 'userform_terminate' : 'class_terminate');

/** The procedures of a project that count references (none without a Class_Terminate). */
export function countingProcedures(bound: BoundProgram): ReadonlySet<BoundProcedure> {
	const out = new Set<BoundProcedure>();
	const procs = [...bound.procedures()];
	for (const p of procs) if (touchesObjects(bound, p)) out.add(p);
	// A failed Initialize leaves the new object to its Terminate.
	for (const m of bound.modules) {
		if (!terminates(m)) continue;
		const initialize = m.kind === 'form' ? 'userform_initialize' : 'class_initialize';
		for (const p of m.procedures) if (p.name.toLowerCase() === initialize) out.add(p);
	}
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
		// Unload drops a form's default instance, which the statement that names it may hold last.
		if (b?.kind === 'class' && b.module.kind === 'form') found = true;
		forEachChild(n as never, visit as never);
	};
	forEachStatement(p.declaration.body, visit);
	return found;
}

/**
 * What a procedure holds while it runs, in the reverse of the order it gives them up: its result
 * first, when it fails, then its variables in the order of their names (`src/order/release.ts`),
 * then its ByVal object parameters, which its caller keeps meanwhile. One that is given another
 * object, and a Variant, is a variable like the others. A cell counts for itself; naming it here
 * releases it. Only once its body is translated (`complete`) is it known which undeclared names are
 * variables.
 */
export function objectSlots(proc: ProcedureContext, complete = false): Expr[] | undefined {
	const bp = proc.procedure;
	if (!proc.ctx.facts.counting.has(bp)) return undefined;
	const { basic } = proc.ctx.module;
	const given: Expr[] = [];
	const named: { readonly name: string; readonly slot: Expr }[] = [];
	for (const p of bp.params) {
		const slot = id(proc.localName(p));
		if (p.paramArray) {
			if (proc.ctx.facts.arrayRests.has(p)) given.push(slot);
		} else if (p.passing !== 'ByVal' || !holdsObject(p.type)) continue;
		else if (basic || (p.type.kind === 'object' && !p.usage.setWritten)) given.push(slot);
		else named.push({ name: p.name, slot });
	}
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
		named.push({ name: local.name, slot: id(proc.localName(local)) });
	}
	const result =
		proc.resultName && bp.result && holdsObject(bp.result.type) ? [id(proc.resultName)] : [];
	if (basic) return [...given, ...result, ...named.map((v) => v.slot)];
	const released = releaseOrder(named).map((v) => v.slot);
	return [...given.reverse(), ...released.reverse(), ...result];
}

/** Whether evaluating `e` can make an object or run a procedure, and so drop an object. */
export function callsOut(bound: BoundProgram, e: Expression): boolean {
	let found = false;
	const visit = (n: Expression): void => {
		if (found) return;
		const call = n.kind === 'CallOrIndex' ? bound.invocation(n)?.kind : undefined;
		const b = n.kind === 'Name' || n.kind === 'MemberAccess' ? bound.binding(n)?.kind : undefined;
		if (n.kind === 'New' || n.kind === 'DictionaryAccess') found = true;
		else if (n.kind === 'CallOrIndex') found = call !== 'index' && call !== 'library';
		else found = b === 'procedure' || b === 'member' || b === 'dynamic';
		if (!found) forEachChild(n, visit as never);
	};
	visit(e);
	return found;
}

/** Whether a statement's header must end with what evaluating `parts` drops. */
export const dropsObjects = (
	x: ExpressionTranslator,
	...parts: readonly (Expression | null)[]
): boolean =>
	x.proc?.objectSlots !== undefined &&
	parts.some((e) => e !== null && (callsOut(x.ctx.bound, e) || makesObject(x.ctx.bound, e)));

/** Whether evaluating `e` can make the object of an `As New` place, which waits like a dropped one. */
export function makesObject(bound: BoundProgram, e: Expression): boolean {
	let found = false;
	const visit = (n: Expression): void => {
		const b = n.kind === 'Name' || n.kind === 'MemberAccess' ? bound.binding(n) : undefined;
		if (b?.kind === 'variable') found ||= b.symbol.isNew;
		else if (b?.kind === 'udtField') found ||= b.field.isNew === true;
		if (!found) forEachChild(n, visit as never);
	};
	visit(e);
	return found;
}

/** `value`, evaluated in a statement's header: what that drops terminates before the body. */
export const endTest = (
	x: ExpressionTranslator,
	value: Expr,
	...parts: readonly (Expression | null)[]
): Expr => (dropsObjects(x, ...parts) ? call(x.helper('tested'), [value]) : value);

/** The test that `endTest` made `test` from, or undefined for any other one. */
export function untested(x: ExpressionTranslator, test: Expr): Expr | undefined {
	if (test.kind === 'unary') {
		const operand = untested(x, test.operand);
		return operand && { ...test, operand };
	}
	return test.kind === 'call' &&
		test.callee.kind === 'id' &&
		x.ctx.imports.helperOf(test.callee.name) === 'tested'
		? test.args[0]
		: undefined;
}

/** Whether `e` is a variable of any kind, or an element or field of one. */
const isVariable = (x: ExpressionTranslator, e: Expression): boolean =>
	x.order.isPlace(e) || (e.kind === 'Name' && x.ctx.bound.binding(e)?.kind === 'variable');

/**
 * What tells a block's subject from the others of its procedure, which gives up those of variables
 * and object expressions in source order, then the others (`.5`). A loop's is negative.
 */
export function subjectSlot(x: ExpressionTranslator, offset: number, subject: Expression): Expr {
	const object =
		x.ctx.module.basic || x.typeOf(subject).kind === 'object' || isVariable(x, subject);
	return lit(`${offset}${object ? '' : '.5'}`);
}

/** What a For Each walks: held at least until the loop ends, whatever a variable is set to. */
export function heldCollection(
	x: ExpressionTranslator,
	s: ForEachStatement,
): { source: Expr; release: Stmt[] } {
	const source = x.expr(s.collection);
	const type = x.typeOf(s.collection);
	// An array variable is locked while the loop walks it, and so keeps what it holds.
	const locked = type.kind === 'array' && s.collection.kind === 'Name';
	if (!x.proc?.objectSlots || locked || !holdsObject(type)) return { source, release: [] };
	const hold = x.helper('withSubject');
	const slot = subjectSlot(x, -s.span.start.offset, s.collection);
	// What no variable holds lives until the loop starts again or the procedure ends.
	const kept = !x.ctx.module.basic && !isVariable(x, s.collection);
	const held = call(hold, [slot, source, ...(kept ? [lit('true')] : [])]);
	x.ctx.waits?.like(held, source);
	return { source: held, release: [exprStmt(call(hold, [slot]))] };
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
	const none = id('undefined');
	const { params, isPublic } = proc.procedure;
	const cells = params.filter(
		(p) => isPublic && proc.ctx.facts.refParams.has(p) && holdsObject(p.type),
	);
	const begin = [slots.length ? read : none, proc.ctx.isClass ? id('this') : none];
	if (cells.length) begin.push({ kind: 'array', items: cells.map((p) => id(proc.localName(p))) });
	if (proc.ctx.module.basic) {
		while (begin.length < 3) begin.push(none);
		begin.push(lit('true'));
	}
	while (begin.at(-1) === none) begin.pop();
	const lent = params.flatMap((p): Expr[] => {
		const name = id(proc.localName(p));
		// A ParamArray that the procedure writes is a variable, which counts for itself.
		if (p.paramArray)
			return proc.ctx.facts.arrayRests.has(p) ? [] : [{ kind: 'spread', operand: name }];
		const lends = p.passing !== 'ByVal' && p.type.kind !== 'array' && holdsObject(p.type);
		return lends ? [name] : [];
	});
	return [
		exprStmt(call(x.helper('beginObjects'), begin)),
		{
			kind: 'try',
			block,
			param: error,
			handler: [{ kind: 'throw', value: call(x.helper('failObjects'), [id(error), ...lent]) }],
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
