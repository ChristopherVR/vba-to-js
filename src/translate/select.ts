// `Select Case`: a `switch` when every test is a constant value of a Number or String subject
// (`switch` compares with `===`, which is VBA's `=` for those), else an `if`/`else if` chain on
// the subject, kept in a const for a Case range or an expression (VBA evaluates it once).
import type { CaseTest, Expression, SelectCaseStatement } from 'vba-interpreter/lang';
import { scalarType, VARIANT } from 'vba-interpreter/semantic';
import { READ_VALUE } from '../bridge/async';
import {
	binary,
	call,
	castTo,
	id,
	type Declared,
	type Expr,
	type IfStmt,
	type Stmt,
	type SwitchCase,
} from '../ts/ast';
import type { BodyTranslator } from './body';
import { commentStmt, commentText } from './comments';
import { at } from './context';
import { endsAbruptly } from './jumps';
import { endTest } from './lifetime';
import { comparesAtSinglePrecision, declaredIn } from './comparisons';
import { enumLiteral } from './enums';
import type { TExpr } from './expressions';
import { mayBeNull } from './nullable';
import { isNumber } from './types';
import { textOperand } from './numeric-variant';
import { wideNumber } from './wide';

const STRING = scalarType('String');

export class Selection {
	constructor(private readonly body: BodyTranslator) {}

	private get x() {
		return this.body.x;
	}

	/**
	 * The subject, and whether it is the value of an object: read once, before the
	 * tests, as each of them would read it again.
	 */
	subject(s: SelectCaseStatement): { readonly value: TExpr; readonly read: boolean } {
		let plain = this.x.value(s.subject);
		const expr = this.x.order.alone(s.subject, () => this.x.value(s.subject).expr);
		this.x.ctx.waits?.like(expr, plain.expr);
		plain = { ...plain, expr };
		const value =
			plain.type.kind === 'variant'
				? { ...plain, expr: textOperand(this.x, s.subject, plain.expr) }
				: plain;
		if (!this.x.ctx.objects.mayBeObject(s.subject)) return { value, read: false };
		return {
			value: {
				...value,
				expr: call(this.x.helper(this.x.ctx.options.async ? READ_VALUE : 'asVariant'), [
					value.expr,
				]),
			},
			read: true,
		};
	}

	translate(s: SelectCaseStatement): Stmt[] {
		const { value: plain, read } = this.subject(s);
		const differs = s.cases.some((c) =>
			c.tests.some((t) => t.kind === 'CaseIs' && t.operator === '<>'),
		);
		const subject = {
			...plain,
			expr: endTest(this.x, plain.expr, s.subject),
			// Natively, everything differs from a Null.
			...(differs && mayBeNull(this.x.ctx.bound, s.subject)
				? { type: VARIANT, cat: 'variant' as const }
				: {}),
		};
		const { comments } = this.body.ctx;
		const { start, end: stop } = s.span;
		const first = s.cases[0]?.span.start.offset ?? stop.offset;
		// What is above the first Case, which can be `#Else`, another Select Case and `#End If`.
		const split = comments.isConditional(start.offset, first);
		const above = comments.before(first).map(commentStmt);
		if (!split && this.switchable(s, subject)) return [...above, ...this.asSwitch(s, subject)];
		const pre: Stmt[] = [];
		let value = subject;
		// A Case expression can mutate even a plain variable used as the selector.
		// Keep its original value for all alternatives and subsequent clauses.
		const hasDynamicTest = s.cases.some((clause) =>
			clause.tests.some((test) => test.kind === 'CaseRange' || !this.isConstant(test.value)),
		);
		// The lines that are not compiled have a Case, so the block comes back as Select Case.
		const conditional = comments.isConditional(start.offset, stop.offset);
		if (hasDynamicTest || read || conditional || !isPlain(s.subject)) {
			const name = this.body.proc.fresh('selected');
			// A constant's type is its literal, and TypeScript narrows a Boolean to the value it was
			// given: neither may be compared with another value.
			const { kind } = subject.expr;
			const boolean = subject.cat === 'boolean' && (kind === 'lit' || isPlain(s.subject));
			const type = boolean ? undefined : { str: 'string', lit: 'number' }[kind as string];
			pre.push({
				kind: 'var',
				keyword: 'const',
				name,
				type,
				init: boolean ? castTo(subject.expr, 'boolean') : subject.expr,
				at: at(s.subject.span),
			});
			value = { ...subject, expr: id(name) };
			this.body.ctx.waits?.like(value.expr, subject.expr);
		}
		pre.push(...above);
		const clauses = s.cases;
		let elseHeading: string | undefined;
		const build = (i: number): IfStmt | Stmt[] | undefined => {
			const clause = clauses[i];
			if (!clause) {
				const other = s.elseBody && this.body.elseList(s.elseBody, s);
				elseHeading = other?.heading;
				return other?.body;
			}
			const end =
				clauses[i + 1]?.span.start.offset ??
				this.body.elseStart(clause.body, clause.span.start.offset, s);
			const heading = this.body.heading(clause.body, end);
			const tests = clause.tests.map((t) => this.test({ ...value, read: true }, t));
			const joined = tests.reduce((a, b) => binary('||', a, b));
			// Resuming after an error in a Case test goes on with the statements of that clause.
			const native = clause.tests.every((t) => {
				if (t.kind !== 'CaseValue' || !this.isConstant(t.value)) return false;
				const { cat } = this.x.value(t.value);
				return cat === subject.cat || (isNumber(cat) && isNumber(subject.cat));
			});
			const test =
				native && subject.cat !== 'variant' ? joined : this.body.proc.jumps.condition(joined);
			const then = this.body.list(clause.body, end, clause.span.start.line);
			const other = build(i + 1);
			return {
				kind: 'if',
				test,
				then,
				else: other,
				elseHeading: Array.isArray(other) ? elseHeading : undefined,
				at: at(clause.span),
				heading: heading && commentText(heading),
			};
		};
		const chain = build(0);
		if (chain === undefined) return pre;
		return [...pre, ...(Array.isArray(chain) ? chain : [chain as IfStmt])];
	}

	/** One test of a Case clause, as a condition. */
	test(subject: TExpr, t: CaseTest): Expr {
		const parts = t.kind === 'CaseRange' ? [t.from, t.to] : [t.value];
		return endTest(this.x, this.matches(subject, t), ...parts);
	}

	private matches(subject: TExpr, t: CaseTest): Expr {
		// Beside a subject declared as a String every value is text.
		const text = subject.cat === 'string' && !this.x.ctx.module.basic;
		const other = (of: Expression): TExpr => {
			const value = this.x.value(of);
			return text && value.cat !== 'string'
				? { ...value, expr: this.x.coerced(of, STRING), type: STRING, cat: 'string', read: true }
				: value;
		};
		const compare = (op: string, of: Expression): Expr =>
			this.x.ops.comparisons.condition(op, subject, other(of));
		switch (t.kind) {
			case 'CaseValue':
				return compare('=', t.value);
			case 'CaseIs':
				return compare(t.operator, t.value);
			case 'CaseRange':
				return call(this.x.helper('caseRangeMatches'), [
					compare('>=', t.from),
					compare('<=', t.to),
				]);
		}
	}

	private switchable(s: SelectCaseStatement, subject: TExpr): boolean {
		if (wideNumber(subject.type)) return false;
		if (!(isNumber(subject.cat) || (subject.cat === 'string' && !this.x.ctx.compareText)))
			return false;
		if (s.cases.length < 2) return false;
		return s.cases.every((c) =>
			c.tests.every((t) => {
				if (t.kind !== 'CaseValue' || !this.isConstant(t.value)) return false;
				const v = this.x.value(t.value);
				return subject.cat === 'string'
					? v.cat === 'string'
					: isNumber(v.cat) && !wideNumber(v.type) && !comparesAtSinglePrecision(subject, v);
			}),
		);
	}

	private isConstant(e: Expression): boolean {
		if (e.kind === 'NumberLiteral' || e.kind === 'StringLiteral') return true;
		if (e.kind === 'Unary' && e.operator === '-' && e.operand.kind === 'NumberLiteral') return true;
		const b =
			e.kind === 'Name' || e.kind === 'MemberAccess' ? this.x.ctx.bound.binding(e) : undefined;
		return b?.kind === 'const' || b?.kind === 'enumMember' || b?.kind === 'libraryConstant';
	}

	private isAssigned(e: Expression): boolean {
		const b = e.kind === 'Name' ? this.x.ctx.bound.binding(e) : undefined;
		return !!b && 'symbol' in b && 'usage' in b.symbol && b.symbol.usage.written;
	}

	private asSwitch(s: SelectCaseStatement, subject: TExpr): Stmt[] {
		this.body.proc.breakables.push('switch');
		const cases = s.cases.map((c, i): SwitchCase => {
			const end =
				s.cases[i + 1]?.span.start.offset ?? this.body.elseStart(c.body, c.span.start.offset, s);
			const heading = this.body.heading(c.body, end);
			const body = this.body.list(c.body, end, c.span.start.line);
			return {
				tests: c.tests.map((t) =>
					enumLiteral(
						this.x.ctx.bound,
						this.x.ctx.types,
						this.x.expr((t as { value: Expression }).value),
						subject.type,
					),
				),
				body: endsAbruptly(body) ? body : [...body, { kind: 'break' } as Stmt],
				heading: heading && commentText(heading),
			};
		});
		if (s.elseBody) {
			const { body, heading } = this.body.elseList(s.elseBody, s);
			cases.push({
				tests: [],
				body: endsAbruptly(body) ? body : [...body, { kind: 'break' } as Stmt],
				heading,
			});
		}
		this.body.proc.breakables.pop();
		// TypeScript narrows a variable to the member it was just given.
		const { type } = subject;
		const chosen =
			type.kind === 'scalar' && type.enumName !== null && this.isAssigned(s.subject)
				? castTo(subject.expr, this.x.ctx.types.ts(type))
				: subject.expr;
		const declared = (): Declared => declaredIn(this.x, subject);
		return [{ kind: 'switch', subject: chosen, declared, cases, at: at(s.span) }];
	}
}

/** A subject read directly: a variable, parameter or literal. */
const isPlain = (e: Expression): boolean =>
	e.kind === 'Name' || e.kind === 'NumberLiteral' || e.kind === 'StringLiteral' || e.kind === 'Me';
