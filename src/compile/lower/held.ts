// What a statement has already evaluated while it evaluates the rest (the compiled form of
// vba-interpreter's `compile/held.ts`). An operand is no variable, so nothing counts it: while a
// later argument, or the value a store evaluates last, can run code of the program or of a host, the
// objects, arrays and records before it are held (`rt/pins.ts`). An argument list lets go once it
// is evaluated, the object of a call at the end of the statement. Nothing is emitted in a procedure
// that counts no objects, or when nothing later can run code.
import { forEachChild, type Expression, type Statement } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';
import { lit, rtCall } from '../ir/build';
import type { JsExpr } from '../ir/nodes';
import { PIN_MARK } from './internal';
import type { Lowering } from './lowering';
import type { Lowered } from './repr';

type Operand = Expression | null | undefined;

const known = new WeakMap<BoundProgram, WeakMap<Expression, boolean>>();

/** Whether evaluating `e` may run a procedure, a Class_Initialize or a host's code. */
export function runsCode(bound: BoundProgram, e: Expression): boolean {
	let answers = known.get(bound);
	if (!answers) known.set(bound, (answers = new WeakMap()));
	let answer = answers.get(e);
	if (answer === undefined) {
		answer = calls(bound, e);
		// Depth is bounded by the parser's nesting limit.
		forEachChild(e, (child) => {
			answer = runsCode(bound, child as Expression) || answer;
		});
		answers.set(e, answer);
	}
	return answer;
}

function calls(bound: BoundProgram, e: Expression): boolean {
	if (e.kind === 'New') return true;
	if (e.kind === 'CallOrIndex') {
		const inv = bound.invocation(e);
		if (inv?.kind === 'library') return inv.entry.async === true;
		return inv !== undefined && inv.kind !== 'index';
	}
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess' && e.kind !== 'DictionaryAccess') return false;
	const b = bound.binding(e)?.kind;
	return b === 'procedure' || b === 'member' || b === 'dynamic';
}

/** Whether a statement has more than one call in it. */
function runsMore(bound: BoundProgram, s: Statement): boolean {
	let answer = severalCalls.get(s);
	if (answer !== undefined) return answer;
	let n = 0;
	const stack: (Expression | Statement)[] = [s];
	while (stack.length > 0 && n < 2) {
		const node = stack.pop() as Expression | Statement;
		const called = calls(bound, node as Expression);
		if (called) n++;
		const target = called && node.kind === 'CallOrIndex' ? node.target : null;
		forEachChild(node, (child) => {
			if (child !== target) stack.push(child as Expression);
		});
		// The name in `F(x)` is not a call of its own; the object in `o.F(x)` may be one.
		if (target?.kind === 'MemberAccess' && target.object) stack.push(target.object);
		else if (target?.kind === 'CallOrIndex') stack.push(target);
	}
	answer = n > 1;
	severalCalls.set(s, answer);
	return answer;
}
const severalCalls = new WeakMap<Statement, boolean>();

const ELEMENTS = new Set(['pinE', 'pinN', 'idxRef']);

/** Whether an argument is a reference to an element, as `ArgumentLowerer.reference` makes one. */
function refersToElement(x: JsExpr): boolean {
	if (x.k === 'await') return refersToElement(x.operand);
	if (x.k === 'assign') return refersToElement(x.value);
	if (x.k === 'seq') return x.items.some(refersToElement);
	if (x.k !== 'call' || x.callee.k !== 'rt') return false;
	if (ELEMENTS.has(x.callee.member)) return true;
	return x.args.some(refersToElement);
}

export class HeldLowerer {
	constructor(private readonly L: Lowering) {}

	private runs(e: Operand): boolean {
		return e != null && runsCode(this.L.ctx.bound, e);
	}

	/** Whether one of `later` can drop what was evaluated before it. */
	private mayDrop(later: readonly Operand[]): boolean {
		return this.L.ctx.lifetime && later.some((e) => this.runs(e));
	}

	/** The place of the last argument that may run code, or 0 when none before it needs holding. */
	private until(sources: readonly Operand[]): number {
		let last = sources.length - 1;
		while (last > 0 && !this.runs(sources[last])) last--;
		const holds = (e: Operand): boolean => e != null && this.L.typeOf(e).kind !== 'scalar';
		return last > 0 && sources.slice(0, last).some(holds) ? last : 0;
	}

	/**
	 * The arguments `items`, evaluated from `sources`, those before a call held until the list is
	 * done. `plain` says which hold nothing whatever their source: a converted scalar, a reference.
	 */
	list(
		sources: readonly Operand[],
		items: readonly JsExpr[],
		plain: (i: number) => boolean = () => false,
	): JsExpr[] {
		const out = this.unlocked(sources, items);
		const last = this.L.ctx.lifetime ? this.until(sources) : 0;
		let n = 0;
		for (let i = 0; i < last; i++) {
			const e = sources[i];
			if (e == null || plain(i) || this.L.typeOf(e).kind === 'scalar') continue;
			out[i] = rtCall('hv', out[i] as JsExpr);
			n++;
		}
		if (n === 0) return out;
		this.L.ctx.pins++;
		out[last] = rtCall('hr', out[last] as JsExpr, lit(n));
		return out;
	}

	/**
	 * An element passed ByRef locks its array while the procedure runs (error 10 for a ReDim), not
	 * while the arguments after it are evaluated: those that run code do it with the locks off.
	 */
	private unlocked(sources: readonly Operand[], items: readonly JsExpr[]): JsExpr[] {
		const out = [...items];
		const first = this.L.ctx.statement ? items.findIndex(refersToElement) : -1;
		if (first < 0) return out;
		for (let i = first + 1; i < out.length; i++) {
			if (this.runs(sources[i])) out[i] = rtCall('lk', rtCall('ul', PIN_MARK), out[i] as JsExpr);
		}
		return out;
	}

	/**
	 * The result of a call that was given elements ByRef: their arrays are free again, which only
	 * matters when the statement runs something else too.
	 */
	called(result: Lowered): Lowered {
		const { statement, bound } = this.L.ctx;
		if (!statement || !runsMore(bound, statement)) return result;
		return { ...result, expr: rtCall('fr', PIN_MARK, result.expr) };
	}

	/** The object of a call, or a value stored later: held when one of `later` can drop it. */
	lend(value: JsExpr, later: readonly Operand[]): JsExpr {
		if (!this.mayDrop(later)) return value;
		this.L.ctx.pins++;
		return rtCall('hw', value);
	}

	/**
	 * What an index is applied to: an array only when an argument has to be held too. In the common
	 * `v(i) = w(j)` only a default member of an object could run code.
	 */
	base(value: JsExpr, args: readonly Operand[], stored: Operand = null): JsExpr {
		if (!this.mayDrop([...args, stored])) return value;
		this.L.ctx.pins++;
		return rtCall(this.until(args) === 0 ? 'hb' : 'hw', value);
	}
}
