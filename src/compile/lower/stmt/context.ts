// What every statement lowerer receives: the procedure's lowering services, the sink it writes
// to, and a way to lower nested bodies (so If, loops and With recurse through the dispatcher).
import type { Statement } from 'vba-interpreter/lang';
import { assign, bin, exprStmt, ifStmt, lit, method, prop, rtCall } from '../../ir/build';
import type { JsStmt } from '../../ir/nodes';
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
	const ctx = scope.L.ctx;
	const out: JsStmt[] = [...takeEvents(scope), ...after];
	if (ctx.pins > pinsBefore) {
		out.push(exprStmt(method(prop(GUARD, 'pins'), 'unpin', PIN_MARK)));
	}
	if (ctx.lifetime) {
		const collect = scope.L.settle(rtCall('gc', DEPTH, QUEUE_MARK));
		out.push(ifStmt(bin('>', prop(QUEUE, 'size'), lit(0)), [exprStmt(collect)]));
	}
	return out;
}
