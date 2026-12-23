// What every statement lowerer receives: the procedure's lowering services, the sink it writes
// to, and a way to lower nested bodies (so If, loops and With recurse through the dispatcher).
import { forEachChild, type CaseTest, type Expression, type Statement } from 'vba-interpreter/lang';
import { assign, bin, exprStmt, ifStmt, lit, method, prop, rtCall } from '../../ir/build';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { DEPTH, GUARD, PIN_MARK, QUEUE, QUEUE_MARK } from '../internal';
import type { Lowering } from '../lowering';
import type { AssignmentLowerer } from './assign';
import type { FlowSink } from './sink';

export interface StatementScope {
	readonly L: Lowering;
	readonly sink: FlowSink;
	readonly assignments: AssignmentLowerer;
	body(statements: readonly Statement[]): void;
}

/**
 * A test in a statement's header (`If`, `Case`, `Do While`): what evaluating it borrowed is given
 * back and what it dropped terminates before the body it chooses runs, as at a statement's end.
 */
export function endTest(
	scope: StatementScope,
	tested: readonly (Expression | CaseTest)[],
	test: () => JsExpr,
): JsExpr {
	const { ctx } = scope.L;
	const before = ctx.pins;
	const value = test();
	if (ctx.pins === before && !(ctx.lifetime && tested.some((e) => callsOut(scope, e))))
		return value;
	ctx.pins++;
	return ctx.lifetime
		? scope.L.settle(rtCall('hdr', value, PIN_MARK, DEPTH, QUEUE_MARK))
		: rtCall('hdr', value, PIN_MARK);
}

/** Whether evaluating `e` can make an object or run a procedure. */
export function callsOut(scope: StatementScope, e: Expression | CaseTest): boolean {
	const { bound } = scope.L.ctx;
	let found = false;
	const visit = (n: Expression | CaseTest): void => {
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

/** `$c.ln = n`: the line-table index of the statement about to run (for error locations). */
export function lineStmt(scope: StatementScope, s: Statement): JsStmt[] {
	const ctx = scope.L.ctx;
	if (!ctx.program.options.lineInfo) return takeEvents(scope);
	const n = ctx.program.line({
		module: ctx.module.name,
		procedure: ctx.procOrNull?.name ?? '',
		line: s.span.start.line,
		column: s.span.start.column,
	});
	return [...takeEvents(scope), exprStmt(assign(prop(GUARD, 'ln'), lit(n)))];
}

/** `if ($c.waited) $.hostEvents()`: document events the host queued while the run waited on it. */
function takeEvents(scope: StatementScope): JsStmt[] {
	const { ctx } = scope.L;
	if (!ctx.program.options.hostEvents || !ctx.isAsync) return [];
	const deliver = exprStmt(scope.L.settle(rtCall('hostEvents')));
	return [ifStmt(prop(GUARD, 'waited'), [deliver])];
}

/**
 * What ends a statement: the borrows it made are given back (an array locked for a ByRef element,
 * a held temporary), and in a procedure that counts objects, the objects its frame dropped are
 * terminated (`if ($q.size > 0) $.gc($d, $m)`, awaited when Class_Terminate may wait). `after` runs
 * first, once document events are delivered.
 */
export function endStatement(
	scope: StatementScope,
	pinsBefore: number,
	after: readonly JsStmt[] = [],
): JsStmt[] {
	return [...takeEvents(scope), ...after, ...endHeader(scope, pinsBefore)];
}

/**
 * The same for what a header evaluates once, before its body runs. One that cannot have dropped an
 * object (`drops` false) has nothing to collect.
 */
export function endHeader(scope: StatementScope, pinsBefore: number, drops = true): JsStmt[] {
	const ctx = scope.L.ctx;
	const out: JsStmt[] = [];
	if (ctx.pins > pinsBefore) {
		out.push(exprStmt(method(prop(GUARD, 'pins'), 'unpin', PIN_MARK)));
	}
	if (ctx.lifetime && drops) out.push(collectQueue(scope.L));
	return out;
}

/** `if ($q.size > 0) $.gc($d, $m)`: terminates the objects the frame dropped. */
export function collectQueue(L: Lowering): JsStmt {
	const collect = L.settle(rtCall('gc', DEPTH, QUEUE_MARK));
	return ifStmt(bin('>', prop(QUEUE, 'size'), lit(0)), [exprStmt(collect)]);
}
