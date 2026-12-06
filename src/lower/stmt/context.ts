// What every statement lowerer receives: the procedure's lowering services, the sink it writes
// to, and a way to lower nested bodies (so If, loops and With recurse through the dispatcher).
import type { Statement } from 'vba-interpreter/lang';
import { assign, exprStmt, lit, prop } from '../../ir/build';
import type { JsStmt } from '../../ir/nodes';
import { GUARD } from '../internal';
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
	if (!ctx.program.options.lineInfo) return [];
	const n = ctx.program.line({
		module: ctx.module.name,
		procedure: ctx.procOrNull?.name ?? '',
		line: s.span.start.line,
		column: s.span.start.column,
	});
	return [exprStmt(assign(prop(GUARD, 'ln'), lit(n)))];
}
