// VBA has no NaN and no Infinity: a division by zero is error 11, and text that is not a number
// error 13. Where a program asks (`isNaN(n)`, `isFinite(a / b)`, `total / count || 0`), the numbers
// behind the question get Null for NaN and the largest Double for Infinity: `TsSupport.Calculate` does
// the arithmetic on the way, NumberOrNull and LeadingNumber read text, and what holds such a number is
// a Variant. Null goes through calculations and fails every comparison, as NaN does. Code that never
// asks keeps `a / b`, which is plainer and tells a mistake.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { ANY } from './annotations';
import type { Project } from './files';
import { nameOf } from './name-index';
import { isArithmetic, NumberFlow } from './number-flow';
import { call, copyOf, find, id, isFunction, store, typed } from './rewrite';
import { notNumber, NumberReads } from './number-reads';
import { support } from './support-call';

const QUESTIONS = /^(?:isNaN|isFinite|isInteger|isSafeInteger)$/;
/** The methods of a number. */
const OF_NUMBERS = /^(?:to(?:Fixed|String|Precision|Exponential|LocaleString)|valueOf)$/;
const NO_NUMBER = /^(?:String|Template|Boolean)Literal$|^(?:Array|Object)Expression$/;
/** Methods that give a text or a list. */
const OF_TEXTS =
	/^(?:charAt|concat|join|padEnd|padStart|repeat|replace|replaceAll|slice|split|substr|substring|toFixed|toLowerCase|toString|toUpperCase|trim|trimEnd|trimStart)$/;
const INFINITE = /^(?:NaN|(?:POSITIVE_|NEGATIVE_)?(?:Infinity|INFINITY))$/;
const MATH: Readonly<Record<string, string>> = { sqrt: 'SquareRoot', log: 'Logarithm' };

/** Gives a node the place of another. */
function become(n: B.Node, made: B.Node): void {
	const at = n as unknown as Record<string, unknown>;
	for (const key of Object.keys(at))
		if (!/^(?:loc|start|end|\w+Comments)$/.test(key)) delete at[key];
	Object.assign(at, made);
}

export function notNumbers(project: Project): void {
	new NotNumbers(project).run();
}

class NotNumbers {
	private readonly flow: NumberFlow;
	/** Whether an expression may be NaN or Infinity, for a question that tells 0 from NaN or not. */
	private readonly risks = [new Map<B.Node, boolean>(), new Map<B.Node, boolean>()] as const;
	private readonly seen = [new Set<B.Node>(), new Set<B.Node>()] as const;
	private readonly reads: NumberReads;
	private readonly changes = new Map<B.Node, () => void>();

	constructor(private readonly project: Project) {
		this.flow = new NumberFlow(project);
		this.reads = new NumberReads(this.flow);
	}

	run(): void {
		for (const { program } of this.project.files) {
			for (const n of find(program, (_): _ is B.Node => true)) this.question(n);
		}
		for (const change of this.changes.values()) change();
	}

	/** Looks at what a node asks of a number. */
	private question(n: B.Node): void {
		switch (n.type) {
			case 'CallExpression':
				if (this.isAsking(n)) this.mark(n.arguments[0], true);
				else if (this.flow.isGlobal(n.callee, 'Boolean')) this.mark(n.arguments[0], false);
				else this.ofMatch(n);
				return;
			case 'OptionalCallExpression':
				this.ofMatch(n);
				return;
			case 'BinaryExpression':
				if (/^(?:[<>]=?|[!=]==?)$/.test(n.operator)) this.compared(n);
				else if (/^[/%]$/.test(n.operator) && this.isZero(n.right)) this.mark(n, true);
				return;
			case 'LogicalExpression':
				if (n.operator !== '??') this.mark(n.left, false);
				return;
			case 'UnaryExpression':
				if (n.operator === '!') this.mark(n.argument, false);
				return;
			case 'IfStatement':
			case 'WhileStatement':
			case 'ConditionalExpression':
				this.mark(n.test, false);
		}
	}

	/**
	 * `const [, y, m] = /^(\d+)-(\d+)$/.exec(s)!.map(Number)`: the first item is all of the text,
	 * which is no number, and the program passes over it.
	 */
	private ofMatch(n: B.CallExpression | B.OptionalCallExpression): void {
		const c = n.callee;
		if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return;
		const f = n.arguments[0];
		if (nameOf(c.property, c.computed) !== 'map' || !f || !isFunction(f)) return;
		const item = f.params[0];
		if (item?.type !== 'Identifier' || !this.flow.isMatch(c.object)) return;
		const reads = find(f.body, (x): x is B.CallExpression | B.UnaryExpression => {
			const of = x.type === 'UnaryExpression' ? x.argument : (x as B.CallExpression).arguments?.[0];
			return of?.type === 'Identifier' && of.name === item.name && this.reads.how(x) !== null;
		});
		for (const x of reads) this.mark(x, true);
		if (reads.length) this.giveBack(f);
	}

	/** `x === Infinity`, and `x !== x`, which only NaN is. */
	private compared(n: B.BinaryExpression): void {
		const [l, r] = [plain(n.left), plain(n.right)];
		if (this.isInfinite(r)) this.mark(l, true);
		else if (this.isInfinite(l)) this.mark(r, true);
		else if (/^[!=]==?$/.test(n.operator) && l.type === 'Identifier' && r.type === 'Identifier') {
			if (l.name !== r.name || !this.mark(l, true)) return;
			const asks = call(id('isNaN'), [l]);
			this.changes.set(n, () =>
				become(
					n,
					n.operator.startsWith('!')
						? asks
						: ({ type: 'UnaryExpression', operator: '!', argument: asks } as B.UnaryExpression),
				),
			);
		}
	}

	private isInfinite(node: B.Node): boolean {
		const e = plain(node);
		if (e.type === 'UnaryExpression') return this.isInfinite(e.argument);
		if (e.type === 'Identifier') return INFINITE.test(e.name) && this.flow.isGlobal(e, e.name);
		return (
			e.type === 'MemberExpression' &&
			!e.computed &&
			this.flow.isGlobal(e.object, 'Number') &&
			INFINITE.test((e.property as B.Identifier).name)
		);
	}

	/** `isNaN(x)`, `Number.isNaN(x)` and the same with isFinite and isInteger. */
	private isAsking(n: B.CallExpression): boolean {
		const c = n.callee;
		if (c.type === 'Identifier') return QUESTIONS.test(c.name) && this.flow.isGlobal(c, c.name);
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return false;
		return this.flow.isGlobal(c.object, 'Number') && QUESTIONS.test(c.property.name);
	}

	private isZero(e: B.Node): boolean {
		const at = plain(e);
		return at.type === 'NumericLiteral' && at.value === 0;
	}

	/** Whether a divisor is never 0. */
	private isDivisor(node: B.Node): boolean {
		const e = plain(node);
		if (e.type === 'NumericLiteral') return e.value !== 0;
		if (e.type === 'UnaryExpression' && e.operator === '-') return this.isDivisor(e.argument);
		if (e.type === 'LogicalExpression') return e.operator === '||' && this.isDivisor(e.right);
		if (this.flow.mathOf(e) === 'max')
			return (e as B.CallExpression).arguments.some(
				(a) => a.type === 'NumericLiteral' && a.value > 0,
			);
		const b = e.type === 'Identifier' ? this.flow.binding(e) : null;
		const d = b?.node.type === 'VariableDeclarator' ? b.node : null;
		if (!d?.init || b?.uses.some((u) => u.write)) return false;
		return plain(d.init).type === 'NumericLiteral' && this.isDivisor(d.init);
	}

	/** Whether an expression itself makes NaN or Infinity of plain numbers. */
	private makes(e: B.Node, exact: boolean): boolean {
		if (e.type === 'BinaryExpression') {
			if (exact && e.operator === '**') return true;
			return /^[/%]$/.test(e.operator) && !this.isDivisor(e.right);
		}
		if (e.type === 'AssignmentExpression')
			return /^[/%]=$/.test(e.operator) && !this.isDivisor(e.right);
		if (this.isNaN(e) || MATH[this.flow.mathOf(e) ?? '']) return true;
		const read = this.reads.how(e);
		return !!read && (exact || read !== 'leading');
	}

	private isNaN(e: B.Node): boolean {
		if (e.type === 'MemberExpression') return this.isInfinite(e) && nameOf(e.property) === 'NaN';
		return this.flow.isGlobal(e, 'NaN');
	}

	private isRisky(node: B.Node, exact: boolean): boolean {
		const e = plain(node);
		const risks = this.risks[exact ? 1 : 0];
		const known = risks.get(e);
		if (known !== undefined) return known;
		// Everything it may come from: a variable can depend on itself.
		const all = new Set([e]);
		for (const at of all) {
			if (risks.get(at) || this.makes(at, exact)) {
				risks.set(e, true);
				return true;
			}
			for (const s of this.flow.sources(at)) all.add(plain(s));
		}
		for (const at of all) risks.set(at, false);
		return false;
	}

	/** Notes what has to change for an expression to be Null where it is NaN. */
	private mark(node: B.Node | undefined, exact: boolean): boolean {
		if (!node) return false;
		const e = plain(node);
		if (!this.isRisky(e, exact) || this.flow.isBig(e)) return false;
		const seen = this.seen[exact ? 1 : 0];
		if (seen.has(e)) return true;
		seen.add(e);
		this.change(e, exact);
		for (const s of this.flow.sources(e)) this.mark(s, exact);
		return true;
	}

	private change(e: B.Node, exact: boolean): void {
		const maker = this.flow.makerOf(e);
		if (maker) {
			this.giveBack(maker);
			return;
		}
		const reads = this.reads.how(e);
		if (reads) {
			const made = exact || reads !== 'leading' ? this.reads.orNull(e) : null;
			if (made) this.changes.set(e, () => become(e, made));
			return;
		}
		if (isArithmetic(e)) {
			this.changes.set(e, () => become(e, this.calculate(e.left, e.operator, e.right)));
			return;
		}
		if (e.type === 'AssignmentExpression' && e.operator !== '=') {
			// (`n |= 0` is a number whatever n was.)
			if (e.left.type !== 'Identifier' || /^(?:[&|^]|<<|>>>?)=$/.test(e.operator)) return;
			const left = copyOf(e.left);
			const made = store(e.left, this.calculate(left, e.operator.slice(0, -1), e.right));
			this.changes.set(e, () => become(e, made));
			return;
		}
		if (e.type === 'CallExpression') {
			const math = this.flow.mathOf(e);
			const by = math === 'round' ? 'RoundNumber' : MATH[math ?? ''];
			if (by && e.arguments.length === 1) {
				this.changes.set(e, () => become(e, support(by, e.arguments, notNumber())));
				return;
			}
			const f = this.flow.target(e);
			if (f) this.giveBack(f);
			return;
		}
		this.hold(e);
	}

	/** Makes the result of a function a Variant. */
	private giveBack(f: B.Function): void {
		if (this.isNumber(f.returnType))
			this.changes.set(f, () => void (f.returnType = typed(notNumber())));
	}

	/** Makes the variable, parameter or field that an expression names a Variant. */
	private hold(e: B.Node): void {
		if (e.type === 'MemberExpression' || e.type === 'OptionalMemberExpression') {
			if (e.computed || e.property.type !== 'Identifier') return;
			this.holdField(e.property.name);
			const getter = this.flow.getter(e.property.name);
			if (getter) this.giveBack(getter);
			return;
		}
		const b = e.type === 'Identifier' ? this.flow.binding(e) : null;
		if (!b) return;
		const own =
			b.node.type === 'VariableDeclarator'
				? b.node.id
				: b.kind === 'parameter' && b.fn && isFunction(b.fn)
					? b.fn.params
							.map((p) => (p.type === 'AssignmentPattern' ? p.left : p))
							.find((p) => p.type === 'Identifier' && p.name === b.name)
					: null;
		if (own?.type !== 'Identifier' || (own.typeAnnotation && !this.isNumber(own.typeAnnotation)))
			return;
		// (`if (!Array.isArray(x)) return x;` of a parameter without a type: it has more than numbers.)
		if (!own.typeAnnotation && b.uses.some((u) => this.isOfObject(u.parent, u.id))) return;
		const isOpen = !own.typeAnnotation && this.isMixed(e);
		this.changes.set(own, () => void (own.typeAnnotation = typed(isOpen ? ANY : notNumber())));
	}

	/** Whether what an expression comes from is a text in some place, so that `+` may join it. */
	private isMixed(node: B.Node): boolean {
		const all = new Set([plain(node)]);
		for (const at of all) {
			if (NO_NUMBER.test(at.type)) return true;
			if (at.type === 'CallExpression' || at.type === 'OptionalCallExpression') {
				const c = plain(at.callee);
				const name = c.type === 'MemberExpression' ? nameOf(c.property, c.computed) : null;
				if (OF_TEXTS.test(name ?? '')) return true;
			}
			if (at.type === 'BinaryExpression' && at.operator !== '+') continue;
			if (at.type === 'LogicalExpression') all.add(plain(at.left));
			for (const s of this.flow.sources(at)) all.add(plain(s));
		}
		return false;
	}

	/** Whether a use of a variable is that of an object, an array or a text. */
	private isOfObject(p: B.Node, use: B.Node): boolean {
		if (p.type === 'CallExpression') return p.callee !== use && this.isArrayTest(p.callee);
		if (p.type !== 'MemberExpression' && p.type !== 'OptionalMemberExpression') return false;
		if (p.object !== use) return false;
		return p.computed || !OF_NUMBERS.test(nameOf(p.property) ?? '');
	}

	private isArrayTest(callee: B.Node): boolean {
		return (
			callee.type === 'MemberExpression' &&
			nameOf(callee.object) === 'Array' &&
			nameOf(callee.property) === 'isArray'
		);
	}

	private holdField(name: string): void {
		for (const { program } of this.project.files)
			for (const n of find(
				program,
				(n): n is B.TSPropertySignature | B.ClassProperty =>
					n.type === 'TSPropertySignature' || n.type === 'ClassProperty',
			))
				if (n.key.type === 'Identifier' && n.key.name === name && this.isNumber(n.typeAnnotation))
					this.changes.set(n, () => void (n.typeAnnotation = typed(notNumber())));
	}

	private isNumber(t: B.Node | null | undefined): boolean {
		return t?.type === 'TSTypeAnnotation' && t.typeAnnotation.type === 'TSNumberKeyword';
	}

	private calculate(l: B.Node, operator: string, r: B.Node): B.CallExpression {
		const sign = { type: 'StringLiteral', value: operator } as B.StringLiteral;
		return support('Calculate', [l, sign, r], notNumber());
	}
}
