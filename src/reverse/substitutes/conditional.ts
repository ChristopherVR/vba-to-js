// Conditional values. VBA's `IIf` evaluates both branches and `And`/`Or` both operands, so where
// that would run code TypeScript skips (a call, a member of what may be Nothing), the value is a
// temporary set by `If ... Else`:
// - `c ? a : b` is `IIf(c, a, b)` when both branches are literals or variables, else a temporary;
// - `a ?? b` tests `TsSupport.IsNullish(a)` (Empty, Null or Nothing) and runs `b` only then;
// - `a && f()` and `a || f()` run `f()` only when TypeScript would;
// - `a?.b`, `a?.[i]` and `a?.f()` give Empty when `a` is nullish, without touching `a.b`;
// - `a ??= b`, `a ||= b` and `a &&= b` are an `If` around the assignment.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, PREC, wrap, type Out } from '../syntax';
import { CHANGES_ARRAY } from '../order/places';
import { VARIANT } from '../types';
import { isNumber } from './numbers';

/** A literal or a variable: evaluating it twice, or when not needed, does nothing. */
const isPlain = (e: B.Node): boolean =>
	e.type === 'StringLiteral' ||
	e.type === 'NumericLiteral' ||
	e.type === 'BooleanLiteral' ||
	e.type === 'NullLiteral' ||
	(e.type === 'TemplateLiteral' && e.expressions.length === 0) ||
	(e.type === 'Identifier' && e.name !== 'undefined') ||
	(e.type === 'UnaryExpression' && e.operator === '-' && e.argument.type === 'NumericLiteral');

/** What fails on a kind of value: Nothing in a comparison, a text in a sum. */
const ORDER = /^[<>]=?$/;
const SUMS = /^(?:[-+*/%]|\*\*)$/;

/**
 * Whether evaluating an expression can neither run code nor fail (calls, members, new; `n > 1` of
 * null; `a / b` of 0).
 */
function isSafe(e: B.Node, x: ExpressionWriter): boolean {
	const safe = (n: B.Node): boolean => isSafe(n, x);
	const holds = (n: B.Node, isSum: boolean): boolean => {
		const t = x.kindOf(n);
		if (!t || t.object || t.nul || t.json || t.list || t.array) return false;
		return t.name !== 'Variant' || (!!t.plain && !(isSum && t.mixed));
	};
	switch (e.type) {
		case 'UnaryExpression':
			if (/^[-+~]$/.test(e.operator) && !holds(e.argument, true)) return false;
			return e.operator !== 'delete' && safe(e.argument);
		case 'BinaryExpression':
			if (ORDER.test(e.operator) || SUMS.test(e.operator)) {
				const isSum = !ORDER.test(e.operator);
				if (!holds(e.left, isSum) || !holds(e.right, isSum)) return false;
			}
			if (/^[/%]$/.test(e.operator) && !(e.right.type === 'NumericLiteral' && e.right.value))
				return false;
			if (e.operator === 'in') {
				// (`o && 'key' in o`: where there may be no object, nothing can be asked of it.)
				const t = x.kindOf(e.right);
				if (!t || t.name === 'Variant' || t.nul || t.undef || t.missing) return false;
			}
			return e.left.type !== 'PrivateName' && safe(e.left) && safe(e.right);
		case 'LogicalExpression':
			return safe(e.left) && safe(e.right);
		case 'ParenthesizedExpression':
		case 'TSAsExpression':
		case 'TSNonNullExpression':
			return safe(e.expression);
		case 'TemplateLiteral':
			return e.expressions.every(safe);
		default:
			return isPlain(e) || e.type === 'ThisExpression';
	}
}

/** One link of an optional chain: `.b`, `[i]` or `(args)`, and whether it starts with `?.`. */
interface Link {
	readonly node:
		| B.MemberExpression
		| B.OptionalMemberExpression
		| B.CallExpression
		| B.OptionalCallExpression;
	readonly optional: boolean;
}

export class ConditionalWriter {
	constructor(private readonly x: ExpressionWriter) {}

	private get st() {
		return this.x.st;
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** `c ? a : b`. */
	ternary(e: B.ConditionalExpression): Out {
		if (!this.x.ctx.handwritten) {
			this.x.ctx.semantics(
				e,
				'A conditional expression is written as IIf, which evaluates both branches',
			);
			return this.iif(e);
		}
		if (isPlain(e.consequent) && isPlain(e.alternate)) return this.iif(e);
		this.x.ctx.substitute(
			e,
			'A conditional expression is a temporary set by If ... Else, so only the branch taken runs (IIf would run both)',
		);
		const type = this.x.kindOf(e);
		const t = this.x.temp('choice', type);
		this.x.before(() => {
			this.st.emit(`If ${this.test(e.test)} Then`);
			this.st.nested(() =>
				this.st.emit(this.x.store(t, e.consequent, this.x.text(e.consequent), type)),
			);
			this.st.w.line('Else');
			this.st.nested(() =>
				this.st.emit(this.x.store(t, e.alternate, this.x.text(e.alternate), type)),
			);
			this.st.w.line('End If');
		});
		return atom(t);
	}

	private iif(e: B.ConditionalExpression): Out {
		return atom(
			`IIf(${this.test(e.test)}, ${this.x.text(e.consequent)}, ${this.x.text(e.alternate)})`,
		);
	}

	/** `a ?? b`. */
	coalesce(e: B.LogicalExpression): Out {
		this.x.ctx.substitute(
			e,
			'a ?? b is a temporary set by If: b runs only when a is Empty, Null or Nothing (TypeScript: undefined or null)',
		);
		const type = this.x.kindOf(e);
		const t = this.x.temp('value', type);
		const left = this.once(e.left);
		this.x.before(() => {
			this.st.emit(`If ${this.support.call('IsNullish')}(${left.text}) Then`);
			this.st.nested(() => this.st.emit(this.x.store(t, e.right, this.x.text(e.right), type)));
			this.st.w.line('Else');
			this.st.nested(() => this.st.emit(this.x.store(t, left.node, left.text, type)));
			this.st.w.line('End If');
		});
		return atom(t);
	}

	/** An expression evaluated once: itself when plain, else a temporary holding it. */
	private once(e: B.Expression): { text: string; node: B.Expression } {
		if (isPlain(e)) return { text: this.x.text(e), node: e };
		const type = this.x.kindOf(e);
		// What may be missing needs a Variant: a Double would hold 0 for it.
		const v = this.x.temp('subject', type?.object || type?.list ? type : null);
		const text = this.x.text(e);
		this.x.before(() => this.st.emit(this.x.store(v, e, text, type)));
		return { text: v, node: this.x.alias(v, type) };
	}

	/** `a && b`, `a || b` whose right side must run only when TypeScript runs it. */
	shortCircuit(e: B.LogicalExpression): Out | null {
		if (!this.x.ctx.handwritten) return null;
		const boolean = (n: B.Node): boolean => this.x.kindOf(n)?.name === 'Boolean';
		if (boolean(e.left) && boolean(e.right) && isSafe(e.right, this.x)) return null;
		this.x.ctx.substitute(
			e,
			`The right side of ${e.operator} runs only when needed, as in TypeScript, through an If (VBA's ${e.operator === '&&' ? 'And' : 'Or'} evaluates both)`,
		);
		const isAnd = e.operator === '&&';
		if (boolean(e.left) && boolean(e.right)) {
			const t = this.x.temp('test', { ...VARIANT, name: 'Boolean' });
			const left = this.x.write(e.left);
			this.x.before(() => {
				this.st.emit(`${t} = ${isAnd ? 'False' : 'True'}`);
				this.st.emit(`If ${isAnd ? left.text : `Not ${wrap(left, PREC.not)}`} Then`);
				this.st.nested(() => this.st.emit(`${t} = ${this.x.text(e.right)}`));
				this.st.w.line('End If');
			});
			return atom(t);
		}
		// A value (`name || 'none'`): the left value, or the right one when it is falsy (truthy for &&).
		const inferred = this.x.kindOf(e);
		const type = inferred?.object && e.left.type === 'NullLiteral' ? null : inferred;
		const t = this.x.temp('value', type);
		const leftText = this.x.text(e.left);
		// (`node && node.size`: a Variant keeps undefined as Empty, where the node was Nothing.)
		const left = this.x.kindOf(e.left);
		const isUndefined = isAnd && !!left?.undef && !!left.object && !left.list && !type?.object;
		this.x.before(() => {
			this.st.emit(this.x.store(t, e.left, leftText, type));
			const truthy = `${this.support.call('IsTruthy')}(${t})`;
			this.st.emit(`If ${isAnd ? truthy : `Not ${truthy}`} Then`);
			this.st.nested(() => this.st.emit(this.x.store(t, e.right, this.x.text(e.right), type)));
			if (isUndefined) {
				this.st.w.line('Else');
				this.st.nested(() => this.st.emit(`${t} = Empty`));
			}
			this.st.w.line('End If');
		});
		return atom(t);
	}

	truthy(e: B.Expression): Out {
		const value = this.x.write(e);
		if (!this.x.ctx.handwritten || this.x.kindOf(e)?.name === 'Boolean') return value;
		return atom(`${this.support.call('IsTruthy')}(${value.text})`);
	}

	/** The test of an `if`, a loop or a conditional: text, objects and unknown values as truthy or not. */
	test(e: B.Expression): string {
		const t = this.x.kindOf(e);
		const plain = t && !t.list && !t.array && (t.name === 'Boolean' || isNumber(t.name));
		return plain ? this.x.text(e) : this.truthy(e).text;
	}

	/** `a && f();`, `c ? f() : g();` as statements: an `If` around what runs. */
	statement(e: B.LogicalExpression | B.ConditionalExpression): string[] {
		this.x.ctx.substitute(e, 'A conditional used as a statement is an If around what it runs');
		this.x.before(() => {
			if (e.type === 'ConditionalExpression') {
				this.st.emit(`If ${this.test(e.test)} Then`);
				this.branch(e.consequent);
				this.st.w.line('Else');
				this.branch(e.alternate);
			} else {
				const left = e.operator === '??' ? this.x.write(e.left) : this.truthy(e.left);
				const test =
					e.operator === '&&'
						? left.text
						: e.operator === '||'
							? `Not ${wrap(left, PREC.not)}`
							: `${this.support.call('IsNullish')}(${left.text})`;
				this.st.emit(`If ${test} Then`);
				this.branch(e.right);
			}
			this.st.w.line('End If');
		});
		return [];
	}

	/** One branch of a conditional statement, one level deeper. */
	private branch(e: B.Expression): void {
		this.st.nested(() => {
			for (const l of this.x.sub.expressionStatement(e, e)) this.st.emit(l);
			this.st.flush();
		});
	}

	/** `a ??= b`, `a ||= b`, `a &&= b`. */
	assignment(e: B.AssignmentExpression): string | null {
		if (e.operator !== '??=' && e.operator !== '||=' && e.operator !== '&&=') return null;
		const target = e.left as B.Expression;
		const lhs = this.x.text(target);
		const grows = this.st.simple.isGrowing(target);
		const now = grows
			? this.x.text({ ...target, loose: true, read: true, open: true } as B.Expression)
			: lhs;
		const test =
			e.operator === '??='
				? `${this.support.call('IsNullish')}(${now})`
				: e.operator === '||='
					? `Not ${this.support.call('IsTruthy')}(${now})`
					: `${this.support.call('IsTruthy')}(${now})`;
		this.x.ctx.substitute(e, `${e.operator} is an If around the assignment`);
		this.x.before(() => {
			this.st.emit(`If ${test} Then`);
			this.st.nested(() => {
				if (grows) return this.st.emit(this.st.simple.put(target, e.right));
				const text = this.x.text(e.right);
				this.st.emit(
					this.x.sub.collections.json.putBack(target, e.right, text) ??
						this.x.store(lhs, e.right, text, this.x.kindOf(target)),
				);
			});
			this.st.w.line('End If');
		});
		return '';
	}

	/** An optional chain as a value: Empty when a `?.` link meets a nullish value. */
	optional(e: B.OptionalMemberExpression | B.OptionalCallExpression): Out {
		this.x.ctx.substitute(
			e,
			'An optional chain is a temporary set by If: Empty (TypeScript: undefined) when a value before ?. is Empty, Null or Nothing',
		);
		const type = this.x.kindOf(e);
		const t = this.x.temp('value', type);
		this.x.before(() => {
			this.st.emit(`${t} = Empty`);
			this.chain(e, (node) => {
				// (`x?.find(k)` of a function that gives Nothing for undefined.)
				const isOpen = this.x.ctx.handwritten && !!this.x.kindOf(node)?.undef;
				const text = this.x.valueText(node);
				this.st.emit(
					isOpen
						? `${this.support.call('LetAny')} ${t}, ${text}`
						: this.x.store(t, node, text, type),
				);
			});
		});
		return atom(t);
	}

	/** `a?.f();` as a statement: the call when `a` is not nullish. */
	optionalStatement(e: B.OptionalMemberExpression | B.OptionalCallExpression): string[] {
		this.x.ctx.substitute(
			e,
			'An optional call is an If that makes the call only when the value before ?. is not Empty, Null or Nothing',
		);
		this.x.before(() =>
			this.chain(e, (node) => {
				for (const l of this.x.sub.expressionStatement(node, node)) this.st.emit(l);
			}),
		);
		return [];
	}

	private isArray(e: B.Expression): boolean {
		const t = this.x.kindOf(e);
		return this.x.ctx.handwritten && !!(t?.list || t?.array);
	}

	/** Writes the tests of a chain's `?.` links, and `last` with the full expression inside them. */
	private chain(e: B.Node, last: (node: B.Expression) => void): void {
		const links: Link[] = [];
		let base: B.Node = e;
		for (let guard = 0; guard < 10_000; guard++) {
			if (base.type === 'OptionalMemberExpression' || base.type === 'MemberExpression') {
				links.unshift({
					node: base,
					optional: base.type === 'OptionalMemberExpression' && base.optional,
				});
				base = base.object;
			} else if (base.type === 'OptionalCallExpression' || base.type === 'CallExpression') {
				links.unshift({
					node: base,
					optional: base.type === 'OptionalCallExpression' && base.optional,
				});
				base = base.callee;
			} else break;
		}
		let current = this.x.sub.collections.json.settled(base) as B.Expression;
		let depth = 0;
		links.forEach((link, i) => {
			if (link.optional) {
				const kind = this.x.kindOf(current);
				// (Only a Variant holds a Date that is not there.)
				const v = this.x.temp('part', kind?.name === 'Date' ? null : kind);
				this.st.emit(this.x.store(v, current, this.x.text(current)));
				this.st.emit(`If Not ${this.support.call('IsNullish')}(${v}) Then`);
				this.st.w.indent();
				depth++;
				if (changesItem(links.slice(i)) && this.isArray(current))
					current = this.x.sub.collections.json.settled(current) as B.Expression;
				else if (!this.x.order.targets.changesInPlace(link.node, current))
					current = this.x.comesFrom(this.x.alias(v, this.x.kindOf(current)), current);
			}
			current = rebuild(link.node, current);
			if (i === links.length - 1) last(current);
		});
		this.st.flush();
		for (let d = 0; d < depth; d++) {
			this.st.w.dedent();
			this.st.w.line('End If');
		}
	}
}

/**
 * Whether links go to an item and change it: `?.[1]?.push(5)` of `grid[0]`. The array that the first
 * is in is a copy when it is in a variable, so the item is named by its place.
 */
function changesItem(links: readonly Link[]): boolean {
	const isMember = (n: B.Node): n is B.MemberExpression =>
		n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression';
	for (const [i, { node }] of links.entries()) {
		if (!isMember(node)) {
			if (i === 0) return false;
			continue;
		}
		if (node.computed) continue;
		const name = node.property.type === 'Identifier' ? node.property.name : '';
		if (name !== 'at') return i > 0 && CHANGES_ARRAY.test(name);
	}
	return false;
}

/** A link of a chain applied to a new object (or callee), as an ordinary member or call. */
function rebuild(link: Link['node'], object: B.Expression): B.Expression {
	if (link.type === 'OptionalMemberExpression' || link.type === 'MemberExpression')
		return { ...link, type: 'MemberExpression', object, optional: null } as B.MemberExpression;
	return { ...link, type: 'CallExpression', callee: object, optional: null } as B.CallExpression;
}
