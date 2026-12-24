// Whether evaluating an expression can run code of the program or of a host (the compiled form of
// vba-interpreter's `compile/held.ts`), and whether it can do anything but read what is there. The
// lowerers ask it what a statement has to hold or to evaluate first.
import { forEachChild, type Expression, type Statement } from 'vba-interpreter/lang';
import type { BoundProgram } from 'vba-interpreter/semantic';
import { readsValue } from './paren';

/** Whether an evaluation runs code: only when an object's default member is read, or surely. */
export type Runs = 0 | 1 | 2;
const NOTHING: Runs = 0;
export const DEFAULT: Runs = 1;
export const CODE: Runs = 2;

type Operand = Expression | null | undefined;

const known = new WeakMap<BoundProgram, WeakMap<Expression, Runs>>();

/** What evaluating `e` may run: a procedure, a Class_Initialize, a host's code, a default member. */
export function runsOf(bound: BoundProgram, e: Expression): Runs {
	let answers = known.get(bound);
	if (!answers) known.set(bound, (answers = new WeakMap()));
	let answer = answers.get(e);
	if (answer === undefined) {
		answer = calls(bound, e);
		// Depth is bounded by the parser's nesting limit.
		forEachChild(e, (child) => {
			answer = Math.max(runsOf(bound, child as Expression), answer as Runs) as Runs;
		});
		answers.set(e, answer);
	}
	return answer;
}

/** The default member of an operand is read, when it is an object. */
function asks(bound: BoundProgram, operands: readonly Operand[]): Runs {
	const may = operands.some((e) => {
		const kind = e ? bound.typeOf(e).kind : 'scalar';
		return kind === 'variant' || kind === 'object';
	});
	return may ? DEFAULT : NOTHING;
}

function calls(bound: BoundProgram, e: Expression): Runs {
	switch (e.kind) {
		case 'Paren':
			return readsValue(bound, e) ? DEFAULT : NOTHING;
		case 'New':
			return CODE;
		case 'Binary':
			return e.operator === 'Is' ? NOTHING : asks(bound, [e.left, e.right]);
		case 'Unary':
			return asks(bound, [e.operand]);
		case 'CallOrIndex': {
			const inv = bound.invocation(e);
			const args = e.args.map((a) => a.value);
			if (!inv) return NOTHING;
			if (inv.kind === 'index') return asks(bound, args);
			if (inv.kind === 'library') return inv.entry.async === true ? CODE : asks(bound, args);
			return inv.kind === 'dynamic' ? DEFAULT : CODE;
		}
		case 'Name':
		case 'MemberAccess':
		case 'DictionaryAccess': {
			const b = bound.binding(e);
			if (b?.kind === 'variable') return b.symbol.isNew ? CODE : NOTHING;
			if (b?.kind === 'udtField') return b.field.isNew ? CODE : NOTHING;
			const called = ['procedure', 'member', 'dynamic', 'class'];
			return b && called.includes(b.kind) ? CODE : NOTHING;
		}
		default:
			return NOTHING;
	}
}

/** Whether `e` itself, not only a part of it, runs code. */
export const isCall = (bound: BoundProgram, e: Expression): boolean => calls(bound, e) === CODE;

/** Whether a statement has more than one call in it. */
export function runsMore(bound: BoundProgram, s: Statement): boolean {
	let answer = severalCalls.get(s);
	if (answer !== undefined) return answer;
	// A ReDim resizes its array after the calls in its bounds.
	let n = s.kind === 'ReDim' ? 1 : 0;
	const stack: (Expression | Statement)[] = [s];
	while (stack.length > 0 && n < 2) {
		const node = stack.pop() as Expression | Statement;
		const called = calls(bound, node as Expression) === CODE;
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

/** A literal or a constant: the same whatever runs. */
export function isConstant(bound: BoundProgram, e: Expression): boolean {
	if (e.kind === 'Paren') return isConstant(bound, e.expression);
	if (e.kind.endsWith('Literal')) return true;
	const kind = e.kind === 'Name' ? bound.binding(e)?.kind : undefined;
	return kind === 'const' || kind === 'libraryConstant';
}

/** A constant, or a variable whose reading makes no object: evaluating it cannot fail. */
export function isInert(bound: BoundProgram, e: Expression): boolean {
	if (e.kind === 'Paren') return isInert(bound, e.expression);
	if (e.kind === 'Me' || isConstant(bound, e)) return true;
	const b = e.kind === 'Name' ? bound.binding(e) : undefined;
	return (b?.kind === 'variable' && !b.symbol.isNew) || b?.kind === 'param' || b?.kind === 'result';
}
