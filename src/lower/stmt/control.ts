// Structured control flow: If, Select Case, With and Exit. Each is expressed through the
// `FlowSink`, so it lowers to JavaScript `if` chains in a structured procedure and to branches
// and jumps in a flat one.
import type {
	CaseTest,
	ExitStatement,
	IfStatement,
	SelectCaseStatement,
	WithStatement,
} from 'vba-interpreter/lang';
import { assign, bin, exprStmt, lit } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import { LowerError } from '../errors';
import type { Lowered } from '../repr';
import type { StatementScope } from './context';

export class ControlLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	if(s: IfStatement): void {
		const arms = s.branches.map((b) => ({
			test: () => this.L.coerce.toCondition(this.L.expr(b.condition)),
			body: () => this.scope.body(b.body),
		}));
		const otherwise = s.elseBody;
		this.scope.sink.ifElse(arms, otherwise ? () => this.scope.body(otherwise) : null);
	}

	selectCase(s: SelectCaseStatement): void {
		const subject = this.L.expr(s.subject);
		const temp = this.L.ctx.temp('sel');
		this.L.ctx.declare(temp);
		this.scope.sink.code([exprStmt(assign(temp, subject.expr))]);
		const held: Lowered = { ...subject, expr: temp };
		const arms = s.cases.map((c) => ({
			test: () => c.tests.map((t) => this.test(held, t)).reduce((a, b) => bin('||', a, b)),
			body: () => this.scope.body(c.body),
		}));
		const otherwise = s.elseBody;
		this.scope.sink.ifElse(arms, otherwise ? () => this.scope.body(otherwise) : null);
	}

	private test(subject: Lowered, t: CaseTest): JsExpr {
		const ops = this.L.exprs.operators;
		const cond = (l: Lowered): JsExpr => this.L.coerce.toCondition(l);
		switch (t.kind) {
			case 'CaseValue':
				return cond(ops.relation('=', subject, this.L.expr(t.value)));
			case 'CaseIs':
				return cond(ops.relation(t.operator, subject, this.L.expr(t.value)));
			case 'CaseRange': {
				const lo = cond(ops.relation('>=', subject, this.L.expr(t.from)));
				const hi = cond(ops.relation('<=', subject, this.L.expr(t.to)));
				return bin('&&', lo, hi);
			}
		}
	}

	with(s: WithStatement): void {
		const block = this.L.ctx.proc.withBlocks.find((w) => w.statement === s);
		if (!block) throw new LowerError('Unbound With block', s.span);
		const temp = this.L.ctx.temp('with');
		this.L.ctx.declare(temp);
		this.L.ctx.withTemps.set(block.id, temp);
		this.scope.sink.code([exprStmt(assign(temp, this.L.value(s.object)))]);
		this.scope.body(s.body);
		this.scope.sink.code([exprStmt(assign(temp, lit(null)))]);
	}

	exit(s: ExitStatement): void {
		if (s.target === 'Do' || s.target === 'For') this.scope.sink.exitLoop(s.target);
		else this.scope.sink.exitProc();
	}
}
