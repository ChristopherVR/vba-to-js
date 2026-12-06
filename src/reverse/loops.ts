// Loops on the way back. `for (i = a; i <= b; i++)` is `For i = a To b`, with the bounds the
// translator hoisted into constants (`const last = n * 2`) put back; `for (x of c)` is
// `For Each`; `while` and `do ... while` are `Do` loops (`while (!(c))` is `Do Until c`); a
// `break` is `Exit For` or `Exit Do`. A `for` that has no `For` form is written as a `Do While`
// with its update at the end of the body.
import type * as B from '@babel/types';
import { vbaIdentifier } from '../bridge/names';
import type { LoopFrame } from './context';
import type { StatementWriter } from './statements';
import { PREC, binaryOut, unaryOut, wrap, type Out } from './syntax';
import { VARIANT } from './types';

/** Whether `node` mentions any of `names` as an identifier. */
export function mentions(node: unknown, names: ReadonlySet<string>): boolean {
	const stack: unknown[] = [node];
	let budget = 1_000_000;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as Record<string, unknown>;
		if (o.type === 'Identifier' && names.has(o.name as string)) return true;
		for (const [k, v] of Object.entries(o)) {
			if (
				k !== 'loc' &&
				k !== 'leadingComments' &&
				k !== 'trailingComments' &&
				v &&
				typeof v === 'object'
			)
				stack.push(v);
		}
	}
	return false;
}

const isNot = (e: B.Expression): e is B.UnaryExpression & { argument: B.Expression } =>
	e.type === 'UnaryExpression' && e.operator === '!';

export class LoopWriter {
	/** Bound constants put back into the `For` that uses them. */
	private bounds = new Map<string, B.Expression>();

	constructor(private readonly st: StatementWriter) {}

	private get x() {
		return this.st.x;
	}

	private get w() {
		return this.st.w;
	}

	/** An expression, with a hoisted bound constant replaced by its value. */
	private bound(e: B.Expression): Out {
		if (e.type === 'Identifier') {
			const v = this.bounds.get(e.name);
			if (v) return this.x.write(v);
		}
		return this.x.write(e);
	}

	/**
	 * `const last = ...; const step = ...; for (...)`: the constants hold the bounds VBA evaluates
	 * once; they go back into the `For`. Returns how many statements it took (0: not this pattern).
	 */
	boundsBefore(list: readonly B.Statement[], i: number): number {
		const consts = new Map<string, B.Expression>();
		let j = i;
		for (; j < list.length; j++) {
			const s = list[j] as B.Statement;
			if (s.type !== 'VariableDeclaration' || s.kind !== 'const' || s.declarations.length !== 1)
				break;
			const d = s.declarations[0] as B.VariableDeclarator;
			if (d.id.type !== 'Identifier' || d.id.typeAnnotation || !d.init) break;
			consts.set(d.id.name, d.init);
		}
		const loop = list[j];
		if (consts.size === 0 || loop?.type !== 'ForStatement') return 0;
		const names = new Set(consts.keys());
		const header = [loop.init, loop.test, loop.update];
		const used = [...names].every((n) => mentions(header, new Set([n])));
		if (!used || mentions(loop.body, names) || mentions(list.slice(j + 1), names)) return 0;
		for (let k = i; k < j; k++) this.st.lead(list[k] as B.Statement);
		this.bounds = consts;
		try {
			this.loop(loop, null);
		} finally {
			this.bounds = new Map();
		}
		return j - i + 1;
	}

	/** A loop statement (or a labelled one). */
	loop(s: B.Statement, label: string | null): void {
		switch (s.type) {
			case 'LabeledStatement':
				if (this.st.machine?.matches(s)) return this.st.machine.write(s);
				return this.loop(s.body, s.label.name);
			case 'ForStatement':
				return this.forStatement(s, label);
			case 'ForOfStatement':
				return this.forOf(s, label);
			case 'WhileStatement':
				return this.whileLoop(s, label);
			case 'DoWhileStatement':
				return this.doWhile(s, label);
			default:
				this.st.lead(s);
				this.st.ctx.unsupported(s, `A label on a ${s.type} has no VBA equivalent`);
				this.st.list([s], false);
		}
	}

	/** The loop body, with its frame for `break`. */
	private inside(frame: LoopFrame, body: B.Statement, after?: () => void): void {
		this.st.proc.loops.push(frame);
		try {
			this.st.body(body, false);
			if (after) this.st.nested(after);
		} finally {
			this.st.proc.loops.pop();
		}
	}

	private forStatement(s: B.ForStatement, label: string | null): void {
		const shape = this.forShape(s);
		this.st.lead(s);
		if (!shape) {
			// No For form: `init` then `Do While test ... update ... Loop`.
			if (s.init) this.initStatement(s.init);
			if (!s.test && !s.update) this.w.line('Do');
			else this.w.line(s.test ? `Do While ${this.x.text(s.test)}` : 'Do');
			this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
			if (containsContinue(s.body)) this.st.ctx.unsupported(s, 'continue has no VBA equivalent');
			this.inside(
				{ kind: 'Do', label },
				s.body,
				s.update ? () => this.w.line(this.updateText(s.update as B.Expression)) : undefined,
			);
			this.w.line('Loop');
			return;
		}
		if (s.init?.type === 'VariableDeclaration') this.initStatement(s.init, true);
		this.w.line(
			`For ${shape.counter} = ${shape.start} To ${shape.end}${shape.step ? ` Step ${shape.step}` : ''}`,
		);
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		this.inside({ kind: 'For', label }, s.body);
		this.w.line('Next');
	}

	/** `let i = 0` before a loop: `Dim i As Long` (and the assignment when it is not a For). */
	private initStatement(init: B.VariableDeclaration | B.Expression, declarationOnly = false): void {
		if (init.type !== 'VariableDeclaration') {
			this.w.line(this.updateText(init));
			return;
		}
		for (const d of init.declarations) {
			if (d.id.type !== 'Identifier') continue;
			const t = d.id.typeAnnotation
				? this.st.ctx.program.typeOf((d.id.typeAnnotation as B.TSTypeAnnotation).typeAnnotation)
				: null;
			const type =
				t ??
				(d.init?.type === 'NumericLiteral' && !Number.isInteger(d.init.value)
					? { ...VARIANT, name: 'Double' }
					: { ...VARIANT, name: 'Long' });
			const name = vbaIdentifier(d.id.name);
			this.st.proc.declare(d.id.name, { vbaName: name, type, ref: false });
			this.w.line(`Dim ${name} As ${type.name}`);
			if (!declarationOnly && d.init) this.w.line(`${name} = ${this.x.text(d.init)}`);
		}
	}

	/** An update expression as a statement (`i++` is `i = i + 1`). */
	private updateText(e: B.Expression): string {
		if (e.type === 'UpdateExpression') {
			const t = this.x.text(e.argument);
			return `${t} = ${t} ${e.operator === '++' ? '+' : '-'} 1`;
		}
		if (e.type === 'AssignmentExpression') {
			const t = this.x.text(e.left as B.Expression);
			if (e.operator === '=') return `${t} = ${this.x.text(e.right)}`;
			return `${t} = ${t} ${e.operator === '+=' ? '+' : '-'} ${wrap(this.x.write(e.right), PREC.add + 1)}`;
		}
		this.st.ctx.unsupported(e, `A ${e.type} is not a statement in VBA`);
		return `' (not converted: ${e.type})`;
	}

	/** The `For` form of a `for` statement, if it has one. */
	private forShape(
		s: B.ForStatement,
	): { counter: string; start: string; end: string; step: string | null } | null {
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
		const counter = this.x.text(counterNode);
		const same = (e: B.Node): boolean => this.x.text(e as B.Expression) === counter;
		// Step: `i++`, `i--`, `i += k`, `i -= k`.
		const u = s.update;
		let step: Out | null = null;
		let up = true;
		if (u.type === 'UpdateExpression' && same(u.argument)) up = u.operator === '++';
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
		// End: `i <= b` (up), `i >= b` (down), `<`/`>` one short, or the variable-step conditional.
		const t = s.test;
		let end: Out;
		if (t.type === 'ConditionalExpression' && t.consequent.type === 'BinaryExpression') {
			end = this.bound(t.consequent.right as B.Expression);
		} else if (t.type === 'BinaryExpression' && same(t.left)) {
			const r = this.bound(t.right as B.Expression);
			const literal =
				u.type === 'UpdateExpression' ||
				u.right.type === 'NumericLiteral' ||
				u.right.type === 'UnaryExpression';
			if (!literal && t.operator !== '<=' && t.operator !== '>=') return null;
			if (t.operator === '<=' && up) end = r;
			else if (t.operator === '>=' && !up) end = r;
			else if (t.operator === '<' && up && u.type === 'UpdateExpression')
				end = binaryOut('-', r, { text: '1', prec: PREC.atom });
			else if (t.operator === '>' && !up && u.type === 'UpdateExpression')
				end = binaryOut('+', r, { text: '1', prec: PREC.atom });
			else return null;
		} else return null;
		return { counter, start: this.bound(startNode).text, end: end.text, step: step?.text ?? null };
	}

	private forOf(s: B.ForOfStatement, label: string | null): void {
		this.st.lead(s);
		let target: string;
		if (s.left.type === 'VariableDeclaration') {
			const d = s.left.declarations[0] as B.VariableDeclarator;
			const ts = d.id.type === 'Identifier' ? d.id.name : 'item';
			const name = vbaIdentifier(ts);
			this.st.proc.declare(ts, { vbaName: name, type: VARIANT, ref: false });
			this.w.line(`Dim ${name} As Variant`);
			target = name;
		} else target = this.x.text(s.left as B.Expression);
		let source: B.Expression = s.right;
		if (source.type === 'CallExpression' && this.x.calls.helperName(source.callee) === 'each')
			source = source.arguments[0] as B.Expression;
		this.w.line(`For Each ${target} In ${this.x.text(source)}`);
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		this.inside({ kind: 'For', label }, s.body);
		this.w.line('Next');
	}

	private whileLoop(s: B.WhileStatement, label: string | null): void {
		this.st.lead(s);
		const t = s.test;
		if (t.type === 'BooleanLiteral' && t.value) this.w.line('Do');
		else if (isNot(t)) this.w.line(`Do Until ${this.x.text(t.argument)}`);
		else this.w.line(`Do While ${this.x.text(t)}`);
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		this.inside({ kind: 'Do', label }, s.body);
		this.w.line('Loop');
	}

	private doWhile(s: B.DoWhileStatement, label: string | null): void {
		this.st.lead(s);
		this.w.line('Do');
		this.st.ctx.comments.reached(s.loc?.start.line ?? 0);
		this.inside({ kind: 'Do', label }, s.body);
		const t = s.test;
		this.w.line(
			isNot(t) ? `Loop Until ${this.x.text(t.argument)}` : `Loop While ${this.x.text(t)}`,
		);
	}

	/** `break` (or `break label`): `Exit For` or `Exit Do`. */
	exitFor(s: B.BreakStatement): string {
		const loops = this.st.proc.loops;
		const frame = s.label
			? [...loops].reverse().find((f) => f.label === s.label?.name)
			: loops.at(-1);
		if (!frame || frame.kind === 'Select') {
			this.st.ctx.unsupported(s, 'break outside a loop has no VBA equivalent');
			return "' (not converted: break)";
		}
		return `Exit ${frame.kind}`;
	}
}

/** Whether a loop body has a `continue` for this loop (not a nested one). */
function containsContinue(body: B.Statement): boolean {
	let found = false;
	const visit = (n: B.Node): void => {
		if (found) return;
		if (n.type === 'ContinueStatement' && !n.label) found = true;
		if (/^(For|ForOf|ForIn|While|DoWhile)Statement$/.test(n.type) || n.type.includes('Function'))
			return;
		for (const v of Object.values(n)) {
			if (Array.isArray(v))
				v.forEach((c) => c && typeof c === 'object' && 'type' in c && visit(c as B.Node));
			else if (v && typeof v === 'object' && 'type' in v && (v as { type: unknown }).type)
				visit(v as B.Node);
		}
	};
	visit(body);
	return found;
}
