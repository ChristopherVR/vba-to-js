// `Select Case` on the way back. A `switch` is one (cases without a body share the next one's,
// the final `break` of each is dropped). The translator writes a Select Case whose tests are not
// all constants as an `if` chain on the subject (held in a `const selected` when it is not a
// plain variable). Such a chain behind a `selected` constant is written back as `Select Case`;
// a chain on a plain variable stays an `If`, which VBA evaluates the same way.
import type * as B from '@babel/types';
import { OPERATOR_OF_HELPER } from '../bridge/names';
import { checkpoint } from './order/checkpoint';
import { isAmbiguous } from './operators';
import type { StatementWriter } from './statements';
import type { VbaType } from './types';

const JS_COMPARE: Readonly<Record<string, string>> = {
	'===': '=',
	'==': '=',
	'!==': '<>',
	'!=': '<>',
	'<': '<',
	'<=': '<=',
	'>': '>',
	'>=': '>=',
};

/** A comparison of the subject: the VBA operator and the other operand. */
interface Comparison {
	readonly op: string;
	readonly value: B.Expression;
}

const isBreak = (s: B.Statement | undefined): boolean => s?.type === 'BreakStatement' && !s.label;

/** Whether a case body ends without falling into the next case. */
function ends(body: readonly B.Statement[]): boolean {
	const last = body.at(-1);
	if (!last) return false;
	if (last.type === 'BlockStatement') return ends(last.body);
	return ['BreakStatement', 'ReturnStatement', 'ContinueStatement', 'ThrowStatement'].includes(
		last.type,
	);
}

/** A case body without its final `break` (and without the block braces around it). */
function caseBody(body: readonly B.Statement[]): B.Statement[] {
	const flat = body.length === 1 && body[0]?.type === 'BlockStatement' ? body[0].body : body;
	return isBreak(flat.at(-1)) ? flat.slice(0, -1) : [...flat];
}

/** `Kind.Open`, and names alone. */
const KINDS: Readonly<Record<string, string>> = {
	StringLiteral: 'string',
	NumericLiteral: 'number',
	BooleanLiteral: 'boolean',
};

/** The kind of value that a case asks for, when it is written in it. */
const kindOfCase = (e: B.Expression): string | undefined =>
	KINDS[e.type === 'UnaryExpression' && e.operator === '-' ? e.argument.type : e.type];

const isConstantName = (e: B.Expression): boolean =>
	e.type === 'Identifier' ||
	(e.type === 'MemberExpression' && !e.computed && e.object.type === 'Identifier');

export class SelectWriter {
	constructor(private readonly st: StatementWriter) {}

	private get x() {
		return this.st.x;
	}

	private get w() {
		return this.st.w;
	}

	/**
	 * A `switch`. A case that falls through into the next has the next cases' statements
	 * written after its own (up to one that ends), and `default` is `Case Else`, written last
	 * wherever it stands, since VBA tries the cases in order and has no fall through.
	 */
	switchStatement(s: B.SwitchStatement, tail: boolean, label: string | null = null): void {
		if (s.cases.slice(0, -1).some((c) => c.consequent.length > 0 && !ends(c.consequent))) {
			this.fallThrough(s, label);
			return;
		}
		if (this.needsLines(s)) {
			this.fallThrough(s, label, 'A case that needs statements first is tested before the cases');
			return;
		}
		this.st.lead(s);
		const big = this.x.sub.bigints.subject(s.discriminant);
		const odd = big ? null : this.mayBeNothing(s);
		const asked = big || odd?.each ? 'True' : (odd?.text ?? this.x.text(s.discriminant));
		this.st.emit(`Select Case ${asked}`);
		this.st.heading(s.loc?.start.line, s.cases[0]);
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		const groups: {
			tests: string[] | null;
			body: B.Statement[];
			end: number | undefined;
			/** The case that opens the body. */
			from: B.SwitchCase;
		}[] = [];
		let tests: string[] = [];
		let isElse = false;
		s.cases.forEach((c) => {
			if (!c.test) isElse = true;
			else if (big) tests.push(this.x.sub.bigints.same(big, c.test));
			else tests.push(odd?.each ? this.equals(odd.each, c.test) : this.x.text(c.test));
			if (c.consequent.length === 0) return;
			groups.push({
				tests: isElse ? null : tests,
				body: caseBody(c.consequent),
				end: c.loc?.end.line,
				from: c,
			});
			tests = [];
			isElse = false;
		});
		const elseAt = groups.findIndex((g) => g.tests === null);
		if (elseAt >= 0 && elseAt < groups.length - 1) groups.push(...groups.splice(elseAt, 1));
		const frame = this.st.proc.loop('Select', label);
		this.st.proc.loops.push(frame);
		try {
			for (const g of groups) {
				this.st.nested(() => {
					this.w.line(g.tests ? `Case ${g.tests.join(', ')}` : 'Case Else');
					this.st.heading(g.from.loc?.start.line, g.body[0]);
					this.st.nested(() => this.st.proc.scoped(() => this.st.list(g.body, tail, g.end)));
				});
			}
		} finally {
			this.st.proc.loops.pop();
		}
		this.w.line('End Select');
		this.st.loops.ended(frame);
		this.st.ctx.comments.reached(s.loc?.end.line ?? 0);
	}

	/** `a === b` as an expression. */
	private equals(left: B.Expression, right: B.Expression): string {
		return this.x.text({
			type: 'BinaryExpression',
			operator: '===',
			left,
			right,
		} as B.BinaryExpression);
	}

	/**
	 * A subject that may be null or undefined, which `Case 0` and `Case ""` must not fit: as a value
	 * that fits no case. Where a case asks for null, or for 5 of what may be "5", as a variable that
	 * each case compares; so are objects.
	 */
	private mayBeNothing(s: B.SwitchStatement): { text?: string; each?: B.Expression } | null {
		if (!this.st.ctx.handwritten) return null;
		const t = this.x.kindOf(s.discriminant);
		// `Case` compares values: objects are compared with Is.
		const holds = (of: VbaType | null): boolean =>
			!of || of.object === true || (of.name === 'Variant' && !of.array);
		const mayBeObject = (e: B.Node): boolean => {
			if (/Literal$/.test(e.type) || (e.type === 'Identifier' && e.name === 'undefined'))
				return false;
			const { statics, constantEnums } = this.x.ctx.program;
			if (/Literal$/.test(statics.constantValue(e)?.type ?? '')) return false;
			const owner = e.type === 'MemberExpression' ? e.object : null;
			if (owner?.type === 'Identifier' && constantEnums.has(owner.name.toLowerCase())) return false;
			const t = this.x.kindOf(e as B.Expression);
			return holds(t);
		};
		const isSame = holds(t) && s.cases.some((c) => !!c.test && mayBeObject(c.test));
		const mayMiss = !t || t.name === 'Variant' || t.nul || t.plain || (t.missing && !t.object);
		const { operators } = this.x;
		const neverFits = s.cases.some(
			(c) => !!c.test && operators.neverEqual({ left: s.discriminant, right: c.test }),
		);
		if (!(mayMiss || isSame || neverFits) || this.x.types.isForeign(s.discriminant)) return null;
		const isNothing = (e: B.Node | null | undefined): boolean =>
			e?.type === 'NullLiteral' || (e?.type === 'Identifier' && e.name === 'undefined');
		const text = this.x.text(s.discriminant);
		const loose = s.cases.some(
			(c) =>
				!!c.test &&
				!!kindOfCase(c.test) &&
				isAmbiguous(c.test) &&
				this.x.operators.isLoose(s.discriminant, c.test),
		);
		const kinds = new Set(s.cases.flatMap((c) => (c.test ? [kindOfCase(c.test)] : [])));
		const [kind] = kinds;
		const isEach =
			isSame ||
			neverFits ||
			(loose && (kinds.size > 1 || !kind)) ||
			s.cases.some(
				(c) =>
					!!c.test &&
					(isNothing(c.test) || (t?.mixed && this.x.operators.isLoose(s.discriminant, c.test))),
			);
		if (!isEach) {
			const only = loose ? `, "${kind}"` : '';
			return { text: `${this.st.ctx.generated.support.call('CaseValue')}(${text}${only})` };
		}
		if (this.x.isVariable(s.discriminant, text)) return { each: s.discriminant };
		const subject = this.x.temp('selected', null);
		this.st.emit(`${this.st.ctx.generated.support.call('LetAny')} ${subject}, ${text}`);
		return { each: this.x.alias(subject, t) };
	}

	/** Whether the test of a case needs lines before it, which only run when no case before fits. */
	private needsLines(s: B.SwitchStatement): boolean {
		const tests = s.cases.flatMap((c) => (c.test && !/Literal$/.test(c.test.type) ? [c.test] : []));
		if (!this.st.ctx.handwritten || tests.every(isConstantName)) return false;
		const back = checkpoint(this.x);
		const before = this.st.proc.prelude.length;
		for (const t of tests) this.x.text(t);
		const needs = this.st.proc.prelude.length > before;
		back();
		return needs;
	}

	/** Dispatch to a label, then write each case body once, in source order. */
	private fallThrough(
		s: B.SwitchStatement,
		label: string | null,
		reason = 'Switch fall-through uses labels so each case can run into the next',
	): void {
		this.st.ctx.substitute(s, reason);
		this.st.lead(s);
		const proc = this.st.proc;
		const frame = proc.loop('Select', label);
		const done = frame.breakTo();
		const cases = s.cases.map((node) => ({ node, target: proc.names.fresh('SwitchCase') }));
		const subject = this.x.temp('selected', this.x.kindOf(s.discriminant));
		this.st.emit(
			this.x.store(
				subject,
				s.discriminant,
				this.x.text(s.discriminant),
				this.x.kindOf(s.discriminant),
			),
		);
		let fallback = done;
		for (const { node, target } of cases) {
			if (node.test) {
				const test = this.x.kindOf(s.discriminant)?.big
					? this.x.sub.bigints.same(subject, node.test)
					: this.equals(this.x.alias(subject, this.x.kindOf(s.discriminant)), node.test);
				this.st.emit(`If ${test} Then GoTo ${target}`);
			} else fallback = target;
		}
		this.st.emit(`GoTo ${fallback}`);
		proc.loops.push(frame);
		try {
			for (const { node, target } of cases) {
				this.st.label(target);
				this.st.nested(() =>
					proc.scoped(() => this.st.list(node.consequent, false, node.loc?.end.line)),
				);
			}
		} finally {
			proc.loops.pop();
		}
		this.st.loops.ended(frame);
		this.st.ctx.comments.reached(s.loc?.end.line ?? 0);
	}

	/**
	 * `const selected = e; if (...)`, the translator's Select Case on an expression, as
	 * `Select Case`. Returns how many statements it took (0: not this pattern).
	 */
	selected(list: readonly B.Statement[], i: number, tail: boolean): number {
		const s = list[i] as B.Statement;
		let subject: B.Expression;
		let chain: B.Statement | undefined;
		let taken: number;
		if (s.type === 'VariableDeclaration' && s.kind === 'const' && s.declarations.length === 1) {
			const d = s.declarations[0] as B.VariableDeclarator;
			if (d.id.type !== 'Identifier' || !/^selected\d*$/.test(d.id.name) || !d.init) return 0;
			subject = d.init;
			chain = list[i + 1];
			taken = 2;
			if (chain?.type !== 'IfStatement') return 0;
			const branches = this.branches(chain, d.id.name);
			if (!branches) return 0;
			return this.write(s, subject, chain, branches, tail && i + taken === list.length) ? taken : 0;
		}
		return 0;
	}

	/** Each branch's `Case` tests and body, or null when a test is not on the subject. */
	private branches(
		s: B.IfStatement,
		subject: string,
	): { tests: string[] | null; body: B.Statement }[] | null {
		const out: { tests: string[] | null; body: B.Statement }[] = [];
		let node: B.Statement | null | undefined = s;
		while (node) {
			if (node.type !== 'IfStatement') {
				out.push({ tests: null, body: node });
				break;
			}
			const tests = this.tests(this.x.calls.resumedTest(node.test) ?? node.test, subject);
			if (!tests) return null;
			out.push({ tests, body: node.consequent });
			node = node.alternate;
		}
		return out;
	}

	private write(
		start: B.Node,
		subject: B.Expression,
		end: B.Node,
		branches: { tests: string[] | null; body: B.Statement }[],
		tail: boolean,
	): boolean {
		this.st.lead(start);
		// Preserve an explicit, parameterless function call. Its parentheses
		// distinguish a selector evaluated once from the name of a variable.
		const text = this.x.text(subject);
		const call =
			subject.type === 'CallExpression' &&
			subject.arguments.length === 0 &&
			subject.callee.type === 'Identifier' &&
			this.x.ctx.info.functions.has(subject.callee.name.toLowerCase()) &&
			!text.endsWith(')');
		this.w.line(`Select Case ${text}${call ? '()' : ''}`);
		for (const c of this.st.ctx.comments.before(end.loc?.start.line ?? 0)) this.st.comment(c);
		this.st.ctx.comments.reached(end.loc?.start.line ?? 0);
		for (const b of branches) {
			this.st.nested(() => {
				this.w.line(b.tests ? `Case ${b.tests.join(', ')}` : 'Case Else');
				const body = b.body.type === 'BlockStatement' ? b.body.body : [b.body];
				this.st.heading(b.body.loc?.start.line, body[0]);
				// A `break` in an `if` leaves the loop around it (`Exit Do`), not the case.
				this.st.nested(() => this.st.list(body, tail, b.body.loc?.end.line));
			});
		}
		this.w.line('End Select');
		this.st.beside(end.loc?.end.line);
		this.st.ctx.comments.reached(end.loc?.end.line ?? 0);
		return true;
	}

	/** A test as `Case` tests: `x = 1 Or x = 2` is `1, 2`, `x >= 3 And x <= 5` is `3 To 5`. */
	tests(test: B.Expression, subject: string): string[] | null {
		if (test.type === 'LogicalExpression' && test.operator === '||') {
			const l = this.tests(test.left, subject);
			const r = this.tests(test.right, subject);
			return l && r ? [...l, ...r] : null;
		}
		const range = this.rangeParts(test);
		if (range) {
			const l = this.comparison(range[0], subject);
			const r = this.comparison(range[1], subject);
			if (l?.op === '>=' && r?.op === '<=')
				return [`${this.x.text(l.value)} To ${this.x.text(r.value)}`];
			return null;
		}
		const c = this.comparison(test, subject);
		if (!c) return null;
		return [c.op === '=' ? this.x.text(c.value) : `Is ${c.op} ${this.x.text(c.value)}`];
	}

	/** Eager bounds in current output; retain recognition of older `&&` output. */
	private rangeParts(test: B.Expression): [B.Expression, B.Expression] | null {
		if (test.type === 'LogicalExpression' && test.operator === '&&') return [test.left, test.right];
		if (
			test.type !== 'CallExpression' ||
			this.x.calls.helperName(test.callee) !== 'caseRangeMatches' ||
			test.arguments.length !== 2
		)
			return null;
		const [lower, upper] = test.arguments;
		return lower &&
			upper &&
			lower.type !== 'SpreadElement' &&
			upper.type !== 'SpreadElement' &&
			lower.type !== 'ArgumentPlaceholder' &&
			upper.type !== 'ArgumentPlaceholder'
			? [lower, upper]
			: null;
	}

	/** `subject op value` (native or a Variant helper such as `vbEq(subject, value)`). */
	private comparison(e: B.Expression, subject: string): Comparison | null {
		const parts = this.comparisonParts(e);
		if (!parts || this.x.text(parts.subject) !== subject) return null;
		return { op: parts.op, value: parts.value };
	}

	private comparisonParts(
		e: B.Expression,
	): { subject: B.Expression; op: string; value: B.Expression } | null {
		if (e.type === 'BinaryExpression' && JS_COMPARE[e.operator] && e.left.type !== 'PrivateName') {
			return { subject: e.left, op: JS_COMPARE[e.operator] as string, value: e.right };
		}
		const comparison =
			e.type === 'CallExpression' &&
			this.x.calls.helperName(e.callee) === 'isTrue' &&
			e.arguments.length === 1 &&
			e.arguments[0]?.type === 'CallExpression'
				? e.arguments[0]
				: e;
		if (
			comparison.type === 'CallExpression' &&
			comparison.arguments.length >= 2 &&
			comparison.arguments.length <= 4
		) {
			const [subject, value] = comparison.arguments;
			const helper = this.x.calls.helperName(comparison.callee);
			const op = helper ? OPERATOR_OF_HELPER[helper] : undefined;
			if (op && ['=', '<>', '<', '<=', '>', '>='].includes(op)) {
				return { subject: subject as B.Expression, op, value: value as B.Expression };
			}
		}
		return null;
	}
}
