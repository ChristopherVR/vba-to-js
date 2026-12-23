// For, For Each, Do and While, as the JavaScript loop for each. A loop's end and step are evaluated
// once, as VBA does: a bound the body may change is kept in a const first.
import type {
	DoLoopStatement,
	Expression,
	ForEachStatement,
	ForStatement,
	WhileStatement,
} from 'vba-interpreter/lang';
import { mayBeNull } from './nullable';
import { scalarType, VARIANT } from 'vba-interpreter/semantic';
import { binary, call, id, lit, str, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { at, type LoopFrame } from './context';
import { dropsObjects, endTest, heldCollection, holdsObject } from './lifetime';
import { variantExpr } from './numeric-variant';
import { wideNumber } from './wide';
import { isStable, literalNumber } from './stable';
import { categoryOf } from './types';

export class LoopTranslator {
	constructor(private readonly body: BodyTranslator) {}

	private get x() {
		return this.body.x;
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
		const target = this.x.calls.args.refs.target(s.counter);
		const counterType = this.x.typeOf(s.counter);
		let start = this.x.coerced(s.start, counterType);
		// A Variant counter takes an object's value, as every typed one does.
		if (counterType.kind === 'variant' && this.mayBeObject(s.start))
			start = call(this.x.helper('asVariant'), [start]);
		if (counterType.kind === 'variant' && this.unchecked(s.start))
			start = call(this.x.helper('loopBound'), [start, str('start')]);
		const end = this.once(s.end, s, 'End', pre);
		const stepValue0 = s.step ? literalNumber(s.step) : 1;
		// VBA evaluates start, end and step in that order: hoisting end or step hoists start too.
		const reads = !isStable(s.start, s.body, this.body) || this.mayBeObject(s.start);
		if ((pre.length > 0 || stepValue0 === undefined) && reads) {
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
					? { kind: 'postfix', op: up ? '++' : '--', operand: target }
					: {
							kind: 'assign',
							op: up ? '+=' : '-=',
							target,
							value: lit(String(Math.abs(stepValue))),
						};
		} else {
			const step = this.once(s.step as Expression, s, 'Step', pre, true, checked === 'Variant');
			delta = step;
			test = {
				kind: 'cond',
				test: binary('>=', step, lit('0')),
				then: compare(true),
				else: compare(false),
			};
			update = { kind: 'assign', op: '+=', target, value: step };
		}
		if (checked) {
			// Falling past the final bound still stores the incremented value. The
			// runtime checks overflow and keeps the subtype of a Variant counter.
			if (!delta && s.step)
				delta = checked === 'Variant' ? variantExpr(this.x, s.step) : this.x.expr(s.step);
			update = {
				kind: 'assign',
				op: '=',
				target,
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
			init: { kind: 'assign', op: '=', target, value: start },
			test,
			update,
			body: this.body.list(s.body, s.span.end.offset, s.span.start.line),
			at: at(s.span),
		}));
		return [...pre, ...loop];
	}

	/** Whether a bound may be Null, Empty or text, which JavaScript compares in its own way. */
	private unchecked(e: Expression): boolean {
		const variant = this.x.typeOf(e).kind === 'variant' && !this.x.calls.fromHost(e);
		return variant || mayBeNull(this.x.ctx.bound, e);
	}

	/** Whether a loop bound may be an object, whose default member is its value. */
	private mayBeObject(e: Expression): boolean {
		const type = this.x.typeOf(e);
		return (
			type.kind === 'object' ||
			(type.kind === 'variant' &&
				(e.kind === 'MemberAccess' ||
					this.x.calls.fromHost(e) ||
					this.body.ctx.objects.mayBeObject(e)))
		);
	}

	/**
	 * A loop bound evaluated once: the expression itself when it is a literal, a constant or a
	 * variable the body does not assign, else a const before the loop.
	 */
	private once(
		e: Expression,
		{ body: loopBody, counter }: ForStatement,
		role: string,
		pre: Stmt[],
		force = false,
		preserveSubtype = false,
	): Expr {
		const text = categoryOf(this.x.typeOf(e)) === 'string';
		// JavaScript would compare text letter by letter, and join it to the counter.
		const written = text
			? this.x.coerced(e, scalarType('Double'))
			: preserveSubtype
				? variantExpr(this.x, e)
				: this.x.expr(e);
		const object = this.mayBeObject(e);
		const read = object ? call(this.x.helper('asVariant'), [written]) : written;
		const check = this.unchecked(e);
		const value = check ? call(this.x.helper('loopBound'), [read]) : read;
		force ||= object || check || text;
		if (!force && isStable(e, loopBody, this.body, counter)) return value;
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
			left: this.x.calls.args.refs.target(s.element),
			right: this.body.proc.jumps.items(s.collection, iterable),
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
			const t = this.body.control.test(c.expression);
			const not = (operand: Expr): Expr => ({ kind: 'unary', op: '!', operand });
			const { jumps } = this.body.proc;
			if (c.position === 'pre') return jumps.condition(c.mode === 'While' ? t : not(t));
			// A test after the body that fails under Resume Next leaves the loop.
			if (this.body.wrap) return not(jumps.condition(c.mode === 'While' ? not(t) : t));
			return c.mode === 'While' ? t : not(t);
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
			test: this.body.proc.jumps.condition(this.body.control.test(s.condition)),
			body: this.body.list(s.body, s.span.end.offset, s.span.start.line),
			at: at(s.span),
		}));
	}
}
