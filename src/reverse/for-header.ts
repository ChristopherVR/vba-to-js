// The parts of a `for` statement: its `init` and `update` written as statements, and its header
// as a VBA `For` (the counter, its start and end, and the step) when the statement has that shape
// (`for (i = a; i <= b; i++)`, `i--`, `i += k`, a `<` one short) and the body leaves the counter
// alone. The bounds the translator hoisted into constants before the loop are put back meanwhile.
import type * as B from '@babel/types';
import { isPosition, isWhole, stepsWhole } from './counters';
import type { Made } from './desugar/rewrite';
import type { StatementWriter } from './statements';
import { PREC, binaryOut, unaryOut, wrap, type Out } from './syntax';
import { isNumber } from './substitutes/numbers';
import { asClause, VARIANT, type VbaType } from './types';

/** Whether a number is plainly not a whole one, or a quotient that may not be. */
const isFraction = (e: B.Node): boolean =>
	e.type === 'ParenthesizedExpression'
		? isFraction(e.expression)
		: e.type === 'NumericLiteral'
			? !Number.isInteger(e.value)
			: e.type === 'BinaryExpression' &&
				(e.operator === '/' ||
					(/^[-+*]$/.test(e.operator) && (isFraction(e.left) || isFraction(e.right))));

/** A `For` header's parts, as VBA text. */
export interface ForShape {
	readonly counter: string;
	readonly start: string;
	readonly end: string;
	readonly step: string | null;
}

export class ForHeader {
	/** Bound constants put back into the `For` that uses them. */
	private bounds = new Map<string, B.Expression>();

	constructor(private readonly st: StatementWriter) {}

	private get x() {
		return this.st.x;
	}

	/** Runs `body` with the hoisted bound constants `consts` put back. */
	withBounds(consts: Map<string, B.Expression>, body: () => void): void {
		this.bounds = consts;
		try {
			body();
		} finally {
			this.bounds = new Map();
		}
	}

	/** `let i = 0` before a loop: `Dim i As Long` (and the assignment when it is not a For). */
	init(
		init: B.VariableDeclaration | B.Expression,
		loop: B.ForStatement,
		declarationOnly = false,
	): void {
		if (init.type !== 'VariableDeclaration') {
			this.update(init);
			return;
		}
		for (const d of init.declarations) {
			if (d.id.type !== 'Identifier') continue;
			const t = d.id.typeAnnotation
				? this.st.ctx.program.typeOf((d.id.typeAnnotation as B.TSTypeAnnotation).typeAnnotation)
				: null;
			const type =
				t ??
				this.held(d.init) ??
				this.fraction(d, loop) ??
				(d.init?.type === 'NumericLiteral' && !Number.isInteger(d.init.value)
					? { ...VARIANT, name: 'Double' }
					: { ...VARIANT, name: 'Long' });
			const local = this.st.proc.localName(d.id.name, type.name);
			this.st.proc.declare(d.id.name, { vbaName: local.name, type, ref: false }, d.id);
			if (local.dim) this.st.w.line(`Dim ${local.name}${asClause(type)}`);
			if (!declarationOnly && d.init)
				this.st.emit(this.x.store(local.name, d.init, this.x.text(d.init), type));
		}
	}

	/** The type of a variable that starts as something other than a number: `let t = next()`. */
	private held(init: B.Expression | null | undefined): VbaType | null {
		const t = init && this.st.ctx.handwritten ? this.x.kindOf(init) : null;
		if (!t && this.st.ctx.handwritten && init?.type === 'CallExpression') return VARIANT;
		return t && (t.missing || t.list || t.array || !isNumber(t.name)) ? t : null;
	}

	/** The type of a counter that is, or becomes, no whole number: `x += 0.25`. */
	private fraction(d: B.VariableDeclarator, loop: B.ForStatement): VbaType | null {
		if (!this.st.ctx.handwritten || d.id.type !== 'Identifier') return null;
		// `for (let op; (op = next()); )`: what it gets is not known here.
		if (!d.init) return VARIANT;
		const { name } = d.id;
		if (stepsWhole(loop, name, this.x)) {
			if (isWhole(d.init, this.x)) return null;
			if (!isFraction(d.init) && isPosition(loop, name)) return null;
		}
		return this.x.kindOf(d.init) ? { ...VARIANT, name: 'Double' } : VARIANT;
	}

	/** An update expression as a statement (`i++` is `i = i + 1`). */
	update(e: B.Expression): void {
		for (const line of this.updateText(e).split('\n')) this.st.emit(line);
	}

	private updateText(e: B.Expression): string {
		if (e.type === 'UpdateExpression') return this.x.sub.step(e).join('\n');
		if (
			e.type === 'AssignmentExpression' &&
			(this.st.ctx.handwritten || e.left.type === 'MemberExpression')
		)
			return this.st.simple.assignment(e);
		if (e.type === 'AssignmentExpression') {
			e = this.x.order.targets.store(e) as B.AssignmentExpression;
			const t = this.x.text(e.left as B.Expression);
			if (e.operator === '=')
				return this.st.ctx.handwritten
					? this.x.store(t, e.right, this.x.text(e.right), this.x.kindOf(e.left))
					: `${t} = ${this.x.text(e.right)}`;
			const big = this.x.sub.bigints.compound(e);
			if (big) return `${t} = ${big}`;
			return `${t} = ${t} ${e.operator === '+=' ? '+' : '-'} ${wrap(this.x.write(e.right), PREC.add + 1)}`;
		}
		if (e.type === 'SequenceExpression') {
			const parts = e.expressions.map((p) => this.updateText(p));
			return parts.join(': ');
		}
		this.st.ctx.unsupported(
			e,
			`A ${e.type} is not a statement in VBA: write it as an assignment or a call`,
		);
		return `' (not converted: ${e.type})`;
	}

	/** An expression, with a hoisted bound constant replaced by its value. */
	private bound(e: B.Expression): Out {
		if (e.type === 'Identifier') {
			const v = this.bounds.get(e.name);
			if (v) return this.x.write(v);
		}
		// `bounds.last` of `const bounds = forBounds(first, last, step)`.
		if (e.type === 'MemberExpression' && !e.computed && e.object.type === 'Identifier') {
			const v = this.bounds.get(e.object.name);
			if (v?.type === 'CallExpression' && this.x.calls.helperName(v.callee) === 'forBounds') {
				const at = ['first', 'last', 'step'].indexOf((e.property as B.Identifier).name);
				const given = v.arguments[at];
				if (given) return this.x.write(given as B.Expression);
				if (at === 2) return { text: '', prec: PREC.atom };
			}
		}
		return this.x.write(e);
	}

	/** Whether a counter may start between two whole numbers. */
	private isFractional(start: B.Expression, s: B.ForStatement, name: string): boolean {
		return isFraction(start) || !(isWhole(start, this.x) || isPosition(s, name));
	}

	/** The `For` form of a `for` statement, if it has one. */
	shape(s: B.ForStatement): ForShape | null {
		if ((s as Made).moves) return null;
		const init = s.init;
		let counterNode: B.Expression | null = null;
		let startNode: B.Expression | null = null;
		if (
			init?.type === 'AssignmentExpression' &&
			init.operator === '=' &&
			init.left.type !== 'ObjectPattern' &&
			init.left.type !== 'ArrayPattern'
		) {
			counterNode = init.left as B.Expression;
			startNode = init.right;
		} else if (init?.type === 'VariableDeclaration' && init.declarations.length === 1) {
			const d = init.declarations[0] as B.VariableDeclarator;
			if (d.id.type === 'Identifier' && d.init) {
				counterNode = { type: 'Identifier', name: d.id.name } as B.Identifier;
				startNode = d.init;
			}
		}
		if (!counterNode || !startNode || !s.test || !s.update) return null;
		// A For counts with VBA's own arithmetic, which a large BigInt has not.
		if (this.x.kindOf(startNode)?.big) return null;
		const counterNodeText = this.x.probe(counterNode);
		const counter = counterNode.type === 'Identifier' ? counterNode.name : counterNodeText;
		const same = (e: B.Node): boolean =>
			counterNode?.type === 'Identifier'
				? e.type === 'Identifier' && e.name === counter
				: this.x.probe(e) === counterNodeText;
		// Step: `i++`, `i--`, `i += k`, `i -= k`.
		const u = s.update;
		let step: Out | null = null;
		let up = true;
		if (
			u.type === 'AssignmentExpression' &&
			u.operator === '=' &&
			same(u.left) &&
			u.right.type === 'CallExpression' &&
			this.x.calls.helperName(u.right.callee) === 'nextCounter'
		) {
			const [target, , delta] = u.right.arguments;
			if (!target || !same(target)) return null;
			if (delta) step = this.bound(delta as B.Expression);
			if (step?.text === '') step = null;
			up = s.test.type !== 'BinaryExpression' || s.test.operator !== '>=';
		} else if (u.type === 'UpdateExpression' && same(u.argument)) up = u.operator === '++';
		else if (
			u.type === 'AssignmentExpression' &&
			(u.operator === '+=' || u.operator === '-=') &&
			same(u.left)
		) {
			const k = this.bound(u.right);
			step = u.operator === '+=' ? k : unaryOut('-', k);
			up =
				u.operator === '+='
					? !(u.right.type === 'UnaryExpression' && u.right.operator === '-')
					: false;
		} else return null;
		if (!step && !up) step = { text: '-1', prec: PREC.atom };
		// The body must not change the counter: VBA's For keeps its own count.
		if (this.st.ctx.handwritten && assigns(s.body, counter)) return null;
		// End: `i <= b` (up), `i >= b` (down), `<`/`>` one short, or the variable-step conditional.
		const t = s.test;
		const limit = t.type === 'ConditionalExpression' ? t.consequent : t;
		let end: Out;
		if (
			limit.type === 'CallExpression' &&
			['vbLe', 'vbGe'].includes(this.x.calls.helperName(limit.callee) ?? '') &&
			limit.arguments.length === 2 &&
			limit.arguments[0] &&
			same(limit.arguments[0]) &&
			limit.arguments[1]
		) {
			end = this.bound(limit.arguments[1] as B.Expression);
		} else if (t.type === 'ConditionalExpression' && t.consequent.type === 'BinaryExpression') {
			end = this.bound(t.consequent.right as B.Expression);
		} else if (t.type === 'BinaryExpression' && same(t.left)) {
			const literal =
				u.type === 'UpdateExpression' ||
				u.right.type === 'NumericLiteral' ||
				u.right.type === 'UnaryExpression';
			if (!literal && t.operator !== '<=' && t.operator !== '>=') return null;
			const fits =
				(t.operator === '<=' && up) ||
				(t.operator === '>=' && !up) ||
				(t.operator === '<' && up && u.type === 'UpdateExpression') ||
				(t.operator === '>' && !up && u.type === 'UpdateExpression');
			if (!fits) return null;
			// One short of a limit is the last turn only among whole numbers.
			if (/^[<>]$/.test(t.operator) && this.st.ctx.handwritten)
				if (this.isFractional(startNode, s, counter) || isFraction(t.right)) return null;
			const r = this.bound(t.right as B.Expression);
			if (t.operator === '<') end = binaryOut('-', r, { text: '1', prec: PREC.atom });
			else if (t.operator === '>') end = binaryOut('+', r, { text: '1', prec: PREC.atom });
			else end = r;
		} else return null;
		const counterText = this.x.text(counterNode);
		// (What a function keeps is a member of an object, which no For can count with.)
		if (counterNode.type === 'Identifier' && counterText.includes('.')) return null;
		return {
			counter: counterText,
			start: this.bound(startNode).text,
			end: end.text,
			step: step?.text ?? null,
		};
	}
}

/** Whether a statement assigns to a name (outside nested functions). */
function assigns(node: B.Node, name: string): boolean {
	const stack: unknown[] = [node];
	let budget = 1_000_000;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as B.Node;
		if (!('type' in o)) continue;
		if (o.type === 'AssignmentExpression' && o.left.type === 'Identifier' && o.left.name === name)
			return true;
		if (
			o.type === 'UpdateExpression' &&
			o.argument.type === 'Identifier' &&
			o.argument.name === name
		)
			return true;
		for (const [k, v] of Object.entries(o))
			if (k !== 'loc' && v && typeof v === 'object') stack.push(v);
	}
	return false;
}
