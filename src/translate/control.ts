// Control flow: If, Select Case, the loops, With and Exit, as the natural TypeScript statement
// for each. A loop's end and step are evaluated once, as VBA does: a bound the body may change is
// kept in a const first.
import type {
	DoLoopStatement,
	ExitStatement,
	Expression,
	ForEachStatement,
	ForStatement,
	IfStatement,
	SelectCaseStatement,
	Statement,
	WhileStatement,
	WithStatement,
} from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import { binary, call, exprStmt, id, lit, str, type Expr, type IfStmt, type Stmt } from '../ts/ast';
import { VARIANT } from 'vba-interpreter/semantic';
import type { BodyTranslator } from './body';
import { at, type LoopFrame } from './context';
import { dropsObjects, endTest, heldCollection, holdsObject } from './lifetime';
import { variantExpr, wideNumber } from './numeric-variant';
import { Selection } from './select';

export class ControlTranslator {
	readonly select: Selection;

	constructor(private readonly body: BodyTranslator) {
		this.select = new Selection(body);
	}

	private get x() {
		return this.body.x;
	}

	ifStatement(s: IfStatement): Stmt[] {
		const header = this.body.ctx.comments.trailingOn(s.span.start.line);
		const build = (i: number): IfStmt => {
			const branch = s.branches[i];
			if (!branch) throw new Error('if without branches');
			const nextStart =
				s.branches[i + 1]?.span.start.offset ??
				s.elseBody?.[0]?.span.start.offset ??
				s.span.end.offset;
			const then = this.body.list(branch.body, nextStart, branch.span.start.line);
			const rest =
				i + 1 < s.branches.length
					? build(i + 1)
					: s.elseBody
						? this.body.list(s.elseBody, s.span.end.offset, s.elseBody[0]?.span.start.line ?? 0)
						: undefined;
			return {
				kind: 'if',
				test: this.body.proc.jumps.condition(this.test(branch.condition)),
				then,
				else: rest,
				at: at(branch.span),
				trailing: i === 0 && header ? header.text : undefined,
			};
		};
		return [build(0)];
	}

	/** A condition, after which what it dropped terminates. */
	test(e: Expression): Expr {
		return endTest(this.x, this.x.cond(e), e);
	}

	selectCase(s: SelectCaseStatement): Stmt[] {
		return this.select.translate(s);
	}

	/** Runs `translate` with a loop frame open, then labels the loop if a `break` needed it. */
	private loop(kind: LoopFrame['kind'], translate: () => Stmt): Stmt[] {
		const frame: LoopFrame = { kind, label: undefined };
		this.body.proc.breakables.push(frame);
		const stmt = translate();
		this.body.proc.breakables.pop();
		return [frame.label ? { kind: 'labeled', label: frame.label, body: stmt } : stmt];
	}

	forLoop(s: ForStatement): Stmt[] {
		const pre: Stmt[] = [];
		const counter = this.x.expr(s.counter);
		const counterType = this.x.typeOf(s.counter);
		let start = this.x.coerced(s.start, counterType);
		// A Variant counter takes an object's value, as every typed one does.
		if (counterType.kind === 'variant' && this.mayBeObject(s.start))
			start = call(this.x.helper('asVariant'), [start]);
		if (counterType.kind === 'variant' && this.unchecked(s.start))
			start = call(this.x.helper('loopBound'), [start, str('start')]);
		const end = this.once(s.end, s.body, 'End', pre);
		const stepValue0 = s.step ? literalNumber(s.step) : 1;
		// VBA evaluates start, end and step in that order: hoisting end or step hoists start too.
		if ((pre.length > 0 || stepValue0 === undefined) && !isStable(s.start, s.body, this.body)) {
			const first = this.body.proc.fresh('first');
			pre.unshift({
				kind: 'var',
				keyword: 'const',
				name: first,
				init: start,
				at: at(s.start.span),
			});
			const value = start;
			start = id(first);
			this.body.ctx.waits?.like(start, value);
		}
		const stepValue = stepValue0;
		const exact = wideNumber(counterType);
		const compare = (up: boolean) =>
			exact
				? call(this.x.helper(up ? 'vbLe' : 'vbGe'), [counter, end])
				: binary(up ? '<=' : '>=', counter, end);
		const checked =
			counterType.kind === 'variant'
				? 'Variant'
				: counterType.kind === 'scalar' &&
					  (exact ||
							counterType.name === 'Byte' ||
							counterType.name === 'Integer' ||
							counterType.name === 'Single' ||
							counterType.name === 'Date' ||
							(counterType.name === 'Long' &&
								(!Number.isInteger(stepValue0 ?? 1) ||
									(this.body.ctx.options.overflowChecks ?? this.body.proc.jumps.trapsErrors))))
					? counterType.name
					: null;
		let delta: Expr | undefined;
		let test: Expr;
		let update: Expr;
		if (stepValue !== undefined) {
			const up = stepValue >= 0;
			test = compare(up);
			update =
				Math.abs(stepValue) === 1
					? { kind: 'postfix', op: up ? '++' : '--', operand: counter }
					: {
							kind: 'assign',
							op: up ? '+=' : '-=',
							target: counter,
							value: lit(String(Math.abs(stepValue))),
						};
		} else {
			const step = this.once(
				s.step as Expression,
				s.body,
				'Step',
				pre,
				true,
				checked === 'Variant',
			);
			delta = step;
			test = {
				kind: 'cond',
				test: binary('>=', step, lit('0')),
				then: compare(true),
				else: compare(false),
			};
			update = { kind: 'assign', op: '+=', target: counter, value: step };
		}
		if (checked) {
			// Falling past the final bound still stores the incremented value. The
			// runtime checks overflow and keeps the subtype of a Variant counter.
			if (!delta && s.step)
				delta = checked === 'Variant' ? variantExpr(this.x, s.step) : this.x.expr(s.step);
			update = {
				kind: 'assign',
				op: '=',
				target: counter,
				value: call(this.x.helper('nextCounter'), [
					counter,
					str(checked),
					...(delta ? [delta] : []),
				]),
			};
		}
		if (pre.length === 0) start = endTest(this.x, start, s.start);
		else if (dropsObjects(this.x, s.start, s.end, s.step)) pre.push(...this.body.endObjects());
		const loop = this.loop('For', () => ({
			kind: 'for',
			init: { kind: 'assign', op: '=', target: counter, value: start },
			test,
			update,
			body: this.body.list(s.body, s.span.end.offset, s.span.start.line),
			at: at(s.span),
		}));
		return [...pre, ...loop];
	}

	/** Whether a bound may be Null, Empty or text, which JavaScript compares in its own way. */
	private unchecked(e: Expression): boolean {
		return this.x.typeOf(e).kind === 'variant' && !this.x.calls.fromHost(e);
	}

	/** Whether a loop bound may be an object, whose default member is its value. */
	private mayBeObject(e: Expression): boolean {
		const type = this.x.typeOf(e);
		return (
			type.kind === 'object' ||
			(type.kind === 'variant' &&
				(e.kind === 'MemberAccess' ||
					this.x.calls.fromHost(e) ||
					this.body.ctx.waits?.mayBeObject(e) === true))
		);
	}

	/**
	 * A loop bound evaluated once: the expression itself when it is a literal, a constant or a
	 * variable the body does not assign, else a const before the loop.
	 */
	private once(
		e: Expression,
		loopBody: readonly Statement[],
		role: string,
		pre: Stmt[],
		force = false,
		preserveSubtype = false,
	): Expr {
		const written = preserveSubtype ? variantExpr(this.x, e) : this.x.expr(e);
		const object = this.mayBeObject(e);
		const read = object ? call(this.x.helper('asVariant'), [written]) : written;
		const check = this.unchecked(e);
		const value = check ? call(this.x.helper('loopBound'), [read]) : read;
		force ||= object || check;
		if (!force && isStable(e, loopBody, this.body)) return value;
		const counterName = role === 'End' ? 'last' : 'step';
		const name = this.body.proc.fresh(counterName);
		pre.push({ kind: 'var', keyword: 'const', name, init: value, at: at(e.span) });
		const kept = id(name);
		this.body.ctx.waits?.like(kept, value);
		return kept;
	}

	forEach(s: ForEachStatement): Stmt[] {
		const element = this.x.expr(s.element);
		const t = this.x.typeOf(s.collection);
		const { source, release } = heldCollection(this.x, s);
		const resumeItem: Expr[] =
			this.body.wrap && element.kind === 'id' ? [{ kind: 'array', items: [element] }] : [];
		const iterable =
			t.kind === 'object' && t.className?.toLowerCase() === 'collection'
				? source
				: call(this.x.helper('each'), [source, ...resumeItem]);
		const loop = this.loop('For', () => ({
			kind: 'forOf',
			left: element,
			right: iterable,
			body: [
				...(this.body.proc.objectSlots && holdsObject(t.kind === 'array' ? t.element : VARIANT)
					? this.body.endObjects()
					: []),
				...this.body.list(s.body, s.span.end.offset, s.span.start.line),
			],
			at: at(s.span),
		}));
		return [...loop, ...release];
	}

	doLoop(s: DoLoopStatement): Stmt[] {
		const c = s.condition;
		const test = (): Expr => {
			if (!c) return lit('true');
			const t = this.test(c.expression);
			const test: Expr = c.mode === 'While' ? t : { kind: 'unary', op: '!', operand: t };
			return c.position === 'post' ? test : this.body.proc.jumps.condition(test);
		};
		return this.loop('Do', () => {
			const body = this.body.list(s.body, s.span.end.offset, s.span.start.line);
			if (c?.position === 'post') return { kind: 'doWhile', body, test: test(), at: at(s.span) };
			return { kind: 'while', test: test(), body, at: at(s.span) };
		});
	}

	whileLoop(s: WhileStatement): Stmt[] {
		return this.loop('While', () => ({
			kind: 'while',
			test: this.body.proc.jumps.condition(this.test(s.condition)),
			body: this.body.list(s.body, s.span.end.offset, s.span.start.line),
			at: at(s.span),
		}));
	}

	/** `With subject`: a const in a block (or the variable itself when the subject is one). */
	withBlock(s: WithStatement): Stmt[] {
		const subject = this.x.expr(s.object);
		// A variable the block does not assign is its own alias; anything else is evaluated once.
		const simple =
			s.object.kind === 'Name' &&
			subject.kind === 'id' &&
			// Counting objects, the block keeps the object its variable had.
			!(this.body.proc.objectSlots && holdsObject(this.x.typeOf(s.object))) &&
			// A record is reached through its variable in VBA, so the alias follows reassignment.
			(this.x.typeOf(s.object).kind === 'udt' || isStable(s.object, s.body, this.body));
		if (simple) {
			this.body.proc.withs.set(s, subject);
			return this.body.list(s.body, s.span.end.offset, s.span.start.line);
		}
		const name = this.body.proc.fresh(withName(s.object));
		const alias = id(name);
		this.body.ctx.waits?.like(alias, subject);
		this.body.proc.withs.set(s, alias);
		const inner = this.holdSubject(
			s,
			id(name),
			this.body.list(s.body, s.span.end.offset, s.span.start.line),
		);
		return [
			{
				kind: 'block',
				body: [{ kind: 'var', keyword: 'const', name, init: subject, at: at(s.span) }, ...inner],
				at: at(s.span),
			},
		];
	}

	/** The block holds its subject until End With; Exit keeps it until the procedure leaves. */
	private holdSubject(s: WithStatement, subject: Expr, body: Stmt[]): Stmt[] {
		if (!this.body.proc.objectSlots || !holdsObject(this.x.typeOf(s.object))) return body;
		const slot = lit(String(s.span.start.offset));
		const hold = this.x.helper('withSubject');
		const entered = dropsObjects(this.x, s.object) ? this.body.endObjects() : [];
		return [
			exprStmt(call(hold, [slot, subject])),
			...entered,
			...body,
			exprStmt(call(hold, [slot])),
		];
	}

	/** `Exit For`, `Exit Do`, `Exit Sub`, `Exit Function`, `Exit Property`. */
	exit(s: ExitStatement): Stmt[] {
		if (s.target === 'Sub' || s.target === 'Function' || s.target === 'Property') {
			return this.body.proc.exitStatement(s);
		}
		const kind = s.target === 'For' ? 'For' : 'Do';
		const frames = this.body.proc.breakables;
		for (let i = frames.length - 1; i >= 0; i--) {
			const f = frames[i];
			if (typeof f === 'object' && f.kind === kind) {
				if (i === frames.length - 1) return [{ kind: 'break', at: at(s.span) }];
				f.label ??= this.body.proc.label(kind === 'For' ? 'for' : 'do');
				return [{ kind: 'break', label: f.label, at: at(s.span) }];
			}
		}
		return this.body.untranslated(s, `Exit ${s.target} outside a ${s.target} loop`);
	}
}

const literalNumber = (e: Expression): number | undefined => {
	if (e.kind === 'NumberLiteral') return e.value;
	if (e.kind === 'Unary' && e.operator === '-' && e.operand.kind === 'NumberLiteral')
		return -e.operand.value;
	return undefined;
};

/** A readable name for a With subject: its last name, lower camel case. */
function withName(e: Expression): string {
	let n: Expression = e;
	for (;;) {
		if (n.kind === 'CallOrIndex') n = n.target;
		else if (n.kind === 'Paren') n = n.expression;
		else break;
	}
	const name =
		n.kind === 'MemberAccess'
			? n.member.name
			: n.kind === 'Name'
				? n.name.name
				: n.kind === 'New'
					? (n.type.parts.at(-1)?.name ?? 'item')
					: 'item';
	return name.charAt(0).toLowerCase() + name.slice(1);
}

/** Whether a loop bound can be read each pass: a literal, constant or a variable the body never assigns. */
function isStable(e: Expression, loopBody: readonly Statement[], body: BodyTranslator): boolean {
	if (e.kind === 'NumberLiteral' || e.kind === 'StringLiteral') return true;
	if (e.kind === 'Unary' && e.operand.kind === 'NumberLiteral') return true;
	if (e.kind !== 'Name') return false;
	const b = body.ctx.bound.binding(e);
	if (!b) return false;
	if (b.kind === 'const' || b.kind === 'enumMember') return true;
	if (b.kind !== 'variable' && b.kind !== 'param') return false;
	const symbol = b.symbol;
	let written = false;
	const visit = (n: Statement | Expression): void => {
		if (written) return;
		if (n.kind === 'Assignment' && (n.target.kind === 'Name' || n.target.kind === 'MemberAccess')) {
			const t = body.ctx.bound.binding(n.target);
			if (t && 'symbol' in t && t.symbol === symbol) written = true;
		}
		if ((n.kind === 'Call' || n.kind === 'CallOrIndex') && symbol.usage.passedByRef) written = true;
		forEachChild(n as never, visit as never);
	};
	for (const s of loopBody) visit(s);
	return !written;
}
