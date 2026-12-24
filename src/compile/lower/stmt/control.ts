// Structured control flow: If, Select Case, With and Exit. Each is expressed through the
// `FlowSink`, so it lowers to JavaScript `if` chains in a structured procedure and to branches
// and jumps in a flat one.
import { forEachChild, type Statement } from 'vba-interpreter/lang';
import type {
	CaseTest,
	ExitStatement,
	Expression,
	IfStatement,
	SelectCaseStatement,
	WithStatement,
} from 'vba-interpreter/lang';
import { aheadOf } from '../../../order/ahead';
import { assign, bin, exprStmt, lit, method, rtCall, seq, throwStmt } from '../../ir/build';
import { holdsObjects } from '../analysis';
import { pauseIn } from '../debug';
import type { JsExpr, JsStmt } from '../../ir/nodes';
import { LowerError } from '../errors';
import type { Lowered } from '../repr';
import { runsOf } from '../../../order/runs-code';
import { endHeader, endTest, type StatementScope } from './context';

/** Statements after which an element may be another one, or that let other code run. */
const MOVES = new Set(['Erase', 'ReDim', 'Call', 'RaiseEvent', 'Label', 'Get', 'Input', 'ForEach']);
/** Expressions that may run code themselves, whatever is in them. */
const CALLS = new Set([
	'New',
	'Binary',
	'Unary',
	'CallOrIndex',
	'Name',
	'MemberAccess',
	'DictionaryAccess',
]);
/** Assigning to a place of these types leaves arrays and records where they are. */
const STAYS = new Set(['scalar', 'object']);

const STRING = { kind: 'raw', vt: 8 } as const;

export class ControlLowerer {
	constructor(private readonly scope: StatementScope) {}

	private get L() {
		return this.scope.L;
	}

	if(s: IfStatement): void {
		const arms = s.branches.map((b) => ({
			test: () => {
				const test = endTest(this.scope, [b.condition], () => this.L.condition(b.condition));
				return pauseIn(this.L.ctx, b, test);
			},
			body: () => this.scope.body(b.body),
		}));
		const otherwise = s.elseBody;
		this.scope.sink.ifElse(arms, otherwise ? () => this.scope.body(otherwise) : null);
	}

	selectCase(s: SelectCaseStatement): void {
		const pins = this.L.ctx.pins;
		const { ctx } = this.L;
		const ahead = ctx.module.basic
			? []
			: aheadOf(ctx.bound, s.subject, (e) => this.L.calls.args.isReference(e));
		const { before, result } = this.L.order.after(ahead, () =>
			this.L.scalar(this.L.expr(s.subject)),
		);
		const subject = before.length > 0 ? { ...result, expr: seq(...before, result.expr) } : result;
		const end = endHeader(this.scope, pins);
		const temp = this.L.ctx.temp('sel');
		this.L.ctx.declare(temp);
		const held: Lowered = { ...subject, expr: temp };
		const arms = s.cases.map((c) => ({
			test: () => {
				// What the tests of one Case drop goes once the last of them that runs is done.
				const test = endTest(this.scope, c.tests, () =>
					c.tests.map((t) => this.test(held, s.subject, t)).reduce((a, b) => bin('||', a, b)),
				);
				return pauseIn(this.L.ctx, c, test);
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

	/** One Case test: the subject, held in a temporary, against what the Case gives. */
	private test(subject: Lowered, of: Expression, t: CaseTest): JsExpr {
		const ops = this.L.exprs.operators;
		const cond = (l: Lowered): JsExpr => this.L.coerce.toCondition(l);
		const { module } = this.L.ctx;
		// Beside a subject declared as a String every value is text.
		const text = subject.type.kind === 'scalar' && subject.type.vt === 8 && !module.basic;
		const other = (e: Expression): Lowered =>
			text ? { expr: this.L.stored(e, STRING), repr: STRING, type: subject.type } : this.L.expr(e);
		const rel = (op: '=' | '<>' | '<' | '>' | '<=' | '>=', e: Expression): JsExpr =>
			cond(ops.relation(op, subject, other(e), text ? false : this.L.typing(of, e)));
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
		const { L } = this.scope;
		const { ctx } = L;
		const block = ctx.proc.withBlocks.find((w) => w.statement === s);
		if (!block) throw new LowerError('Unbound With block', s.span);
		const pins = ctx.pins;
		const temp = ctx.declare(ctx.temp('with'));
		ctx.withTemps.set(block.id, temp);
		const holds = ctx.lifetime && holdsObjects(block.subjectType);
		const place = block.subjectType.kind === 'udt' && this.isPlace(s.object) && this.moves(s);
		// The block holds its subject: entering it again (GoTo) replaces it, End With releases it, and
		// leaving by Exit or GoTo keeps it until the procedure leaves.
		const held = holds ? (place ? ctx.declare(ctx.temp('subject')) : temp) : null;
		if (held) ctx.holdBlock(held, block.subjectType, L.calls.args.isReference(s.object));
		const enter: JsStmt[] = [];
		if (place) {
			ctx.withRefs.add(block.id);
			enter.push(exprStmt(assign(temp, L.calls.args.reference(s.object))));
			if (held) enter.push(exprStmt(assign(held, rtCall('ws', method(temp, 'get'), held))));
		} else {
			const subject = L.value(s.object);
			enter.push(exprStmt(assign(temp, held ? rtCall('ws', subject, held) : subject)));
		}
		const leave: JsStmt[] = [
			...(held ? [exprStmt(assign(held, rtCall('rl', held)))] : []),
			...(held === temp ? [] : [exprStmt(assign(temp, lit(null)))]),
		];
		const failed = ctx.temp('failed');
		this.scope.sink.code([
			// A subject that fails leaves the block without one, whatever it had when it last ran.
			...(ctx.flat
				? [
						{
							k: 'try' as const,
							block: enter,
							param: failed,
							handler: [...leave, throwStmt(failed)],
							finalizer: null,
						},
					]
				: enter),
			...endHeader(this.scope, pins),
		]);
		this.scope.body(s.body);
		this.scope.sink.code(leave);
	}

	/** An element of an array, or a field: the block looks for its record there again each time. */
	private isPlace(e: Expression): boolean {
		const { bound } = this.L.ctx;
		if (e.kind === 'MemberAccess') return bound.binding(e)?.kind === 'udtField';
		const inv = e.kind === 'CallOrIndex' ? bound.invocation(e) : undefined;
		return inv?.kind === 'index' || (inv?.kind === 'dynamic' && !inv.whole);
	}

	/**
	 * Whether another record may be where the subject of `s` is found while its block runs: after an
	 * Erase, a ReDim, the assignment of an array or a record, or in code the block calls or jumps to.
	 */
	private moves(s: WithStatement): boolean {
		const { bound, program } = this.L.ctx;
		if (program.debug) return true;
		const stack: (Statement | Expression)[] = [...s.body];
		while (stack.length > 0) {
			const node = stack.pop() as Statement | Expression;
			if (MOVES.has(node.kind)) return true;
			if (node.kind === 'Assignment' && !STAYS.has(bound.typeOf(node.target).kind)) return true;
			if (CALLS.has(node.kind) && runsOf(bound, node as Expression) > 0) return true;
			forEachChild(node, (child) => void stack.push(child as Statement | Expression));
		}
		return false;
	}

	exit(s: ExitStatement): void {
		if (s.target === 'Do' || s.target === 'For') this.scope.sink.exitLoop(s.target);
		else this.scope.sink.exitProc();
	}
}
