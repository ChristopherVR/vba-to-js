// Structured control flow: If, Select Case, With and Exit. Each is expressed through the
// `FlowSink`, so it lowers to JavaScript `if` chains in a structured procedure and to branches
// and jumps in a flat one.
import type {
	CaseTest,
	ExitStatement,
	Expression,
	IfStatement,
	SelectCaseStatement,
	WithStatement,
} from 'vba-interpreter/lang';
import { assign, bin, exprStmt, lit, rtCall } from '../../ir/build';
import { holdsObjects } from '../analysis';
import { pauseIn } from '../debug';
import type { JsExpr } from '../../ir/nodes';
import { LowerError } from '../errors';
import type { Lowered } from '../repr';
import { endHeader, endTest, type StatementScope } from './context';

export class ControlLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	if(s: IfStatement): void {
		const arms = s.branches.map((b) => ({
			test: () => {
				const test = endTest(this.scope, b.condition, () => this.L.condition(b.condition));
				return pauseIn(this.L.ctx, b, test);
			},
			body: () => this.scope.body(b.body),
		}));
		const otherwise = s.elseBody;
		this.scope.sink.ifElse(arms, otherwise ? () => this.scope.body(otherwise) : null);
	}

	selectCase(s: SelectCaseStatement): void {
		const pins = this.L.ctx.pins;
		const subject = this.L.scalar(this.L.expr(s.subject));
		const end = endHeader(this.scope, pins);
		const temp = this.L.ctx.temp('sel');
		this.L.ctx.declare(temp);
		const held: Lowered = { ...subject, expr: temp };
		const typed = this.L.exprs.operators.typedOperand(s.subject);
		const arms = s.cases.map((c) => ({
			test: () => {
				const tests = c.tests.map((t) => endTest(this.scope, t, () => this.test(held, typed, t)));
				return pauseIn(
					this.L.ctx,
					c,
					tests.reduce((a, b) => bin('||', a, b)),
				);
			},
			body: () => this.scope.body(c.body),
		}));
		if (this.L.ctx.flat) {
			// Under On Error Resume Next an error in the subject skips the whole Select: the subject
			// temporary is cleared first, and an arm with no body catches the unset subject.
			this.scope.sink.code([
				exprStmt(assign(temp, lit(undefined))),
				exprStmt(assign(temp, subject.expr)),
				...end,
			]);
			arms.unshift({ test: () => bin('===', temp, lit(undefined)), body: () => undefined });
		} else {
			this.scope.sink.code([exprStmt(assign(temp, subject.expr)), ...end]);
		}
		const otherwise = s.elseBody;
		this.scope.sink.ifElse(arms, otherwise ? () => this.scope.body(otherwise) : null);
	}

	/** One Case test; `typed` when the subject is a typed operand (each Case value may add it). */
	private test(subject: Lowered, typed: boolean, t: CaseTest): JsExpr {
		const ops = this.L.exprs.operators;
		const cond = (l: Lowered): JsExpr => this.L.coerce.toCondition(l);
		const rel = (op: '=' | '<>' | '<' | '>' | '<=' | '>=', e: Expression): JsExpr =>
			cond(ops.relation(op, subject, this.L.expr(e), typed || ops.typedOperand(e)));
		switch (t.kind) {
			case 'CaseValue':
				return rel('=', t.value);
			case 'CaseIs':
				return rel(t.operator, t.value);
			case 'CaseRange': {
				const lo = rel('>=', t.from);
				const hi = rel('<=', t.to);
				// A VBA Case range combines both comparisons with eager And (MS-VBAL 5.4.2.10).
				return bin('!==', bin('&', lo, hi), lit(0));
			}
		}
	}

	with(s: WithStatement): void {
		const block = this.L.ctx.proc.withBlocks.find((w) => w.statement === s);
		if (!block) throw new LowerError('Unbound With block', s.span);
		const pins = this.L.ctx.pins;
		const temp = this.L.ctx.temp('with');
		this.L.ctx.declare(temp);
		this.L.ctx.withTemps.set(block.id, temp);
		if (this.L.ctx.lifetime && holdsObjects(block.subjectType)) {
			// The block holds its subject: entering it again (GoTo) replaces it, End With releases
			// it, and leaving by Exit or GoTo keeps it until the procedure leaves.
			this.L.ctx.heldWith.push(temp);
			const enter = exprStmt(assign(temp, rtCall('ws', this.L.value(s.object), temp)));
			this.scope.sink.code([enter, ...endHeader(this.scope, pins)]);
			this.scope.body(s.body);
			this.scope.sink.code([exprStmt(assign(temp, rtCall('rl', temp)))]);
			return;
		}
		const enter = exprStmt(assign(temp, this.L.value(s.object)));
		this.scope.sink.code([enter, ...endHeader(this.scope, pins)]);
		this.scope.body(s.body);
		this.scope.sink.code([exprStmt(assign(temp, lit(null)))]);
	}

	exit(s: ExitStatement): void {
		if (s.target === 'Do' || s.target === 'For') this.scope.sink.exitLoop(s.target);
		else this.scope.sink.exitProc();
	}
}
