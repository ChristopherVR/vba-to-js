// The translator's state machine on the way back. A procedure whose jumps it could not structure
// is a labelled `machine: for (;;) switch (state)` loop with one case per label; each case is a
// label line followed by its statements, and the state changes are the jumps again:
// `state = 'L'; continue machine;` is `GoTo L`, with `returns.push('returnN')` first it is
// `GoSub L` (the `returnN` cases are the points after a GoSub, not labels), `popReturn(returns)`
// is `Return`, and `handling = false; Err.Clear(); state = 'L'` is `Resume L`. The machine's own
// variables (`state`, `handler`, `handling`, `returns`, or `state2` and so on where a VBA name took
// the plain one) and the trap around the switch go away.
import type * as B from '@babel/types';
import { isErrCall } from './errors';
import type { StatementWriter } from './statements';

const MACHINE = 'machine';
/** A machine variable: its role, and a number when the translator had to add one. */
const VARIABLE = /^(state|handler|handling|returns)\d*$/;

type Role = 'state' | 'handler' | 'handling' | 'returns';

/** Whether a statement list holds the translator's state machine. */
export function hasMachine(body: readonly B.Statement[]): boolean {
	return body.some((s) => isMachine(s));
}

function isMachine(s: B.Statement): s is B.LabeledStatement & { body: B.ForStatement } {
	return (
		s.type === 'LabeledStatement' &&
		s.label.name === MACHINE &&
		s.body.type === 'ForStatement' &&
		!s.body.init &&
		!s.body.test &&
		!s.body.update
	);
}

const assigns = (s: B.Statement | undefined, name: string): B.Expression | null =>
	s?.type === 'ExpressionStatement' &&
	s.expression.type === 'AssignmentExpression' &&
	s.expression.left.type === 'Identifier' &&
	s.expression.left.name === name
		? s.expression.right
		: null;

const isContinue = (s: B.Statement | undefined): boolean =>
	s?.type === 'ContinueStatement' && s.label?.name === MACHINE;

export class MachineWriter {
	/** The states that are points after a GoSub, not labels of the procedure. */
	private readonly synthetic = new Set<string>();
	/** The name each machine variable has in this procedure, read from its declaration. */
	private readonly names: Record<Role, string> = {
		state: 'state',
		handler: 'handler',
		handling: 'handling',
		returns: 'returns',
	};

	constructor(private readonly st: StatementWriter) {}

	matches(s: B.Statement): boolean {
		return isMachine(s);
	}

	/** Statements of the machine to skip or rewrite; returns how many it took (0: none). */
	statement(list: readonly B.Statement[], i: number): number {
		const s = list[i] as B.Statement;
		// The machine's variables and the `if (handling) Err.Clear()` after it.
		if (
			s.type === 'VariableDeclaration' &&
			s.declarations.every((d) => d.id.type === 'Identifier' && VARIABLE.test(d.id.name))
		) {
			for (const d of s.declarations) {
				const name = (d.id as B.Identifier).name;
				this.names[VARIABLE.exec(name)?.[1] as Role] = name;
			}
			return this.skip(s);
		}
		const n = this.names;
		if (s.type === 'IfStatement' && s.test.type === 'Identifier' && s.test.name === n.handling)
			return this.skip(s);
		if (assigns(s, n.handler)) return this.skip(s);
		const target = assigns(list[i + 1], n.state);
		if (assigns(s, n.handling)) {
			// `handling = false; Err.Clear(); state = 'L'; continue machine` is `Resume L`.
			const clear = list[i + 1];
			const go = assigns(list[i + 2], n.state);
			const pragma = clear && this.st.ctx.comments.peekTrailing(clear.loc?.end.line ?? 0);
			if (
				isErrCall(clear, 'Clear', this.st) &&
				!pragma &&
				go?.type === 'StringLiteral' &&
				isContinue(list[i + 3])
			) {
				this.st.line(s, `Resume ${go.value}`);
				for (let k = 1; k <= 3; k++) this.st.ctx.comments.reached(list[i + k]?.loc?.end.line ?? 0);
				return 4;
			}
			return this.skip(s);
		}
		// `returns.push('returnN'); state = 'L'; continue machine` is `GoSub L`.
		const pushed = this.pushed(s);
		if (pushed && target?.type === 'StringLiteral' && isContinue(list[i + 2])) {
			this.st.line(s, `GoSub ${target.value}`);
			this.st.ctx.comments.reached(list[i + 2]?.loc?.end.line ?? 0);
			return 3;
		}
		const go = assigns(s, n.state);
		if (go && isContinue(list[i + 1])) {
			if (go.type === 'StringLiteral') this.st.line(s, `GoTo ${go.value}`);
			else this.st.line(s, 'Return');
			this.st.ctx.comments.reached(list[i + 1]?.loc?.end.line ?? 0);
			return 2;
		}
		if (s.type === 'SwitchStatement') return this.onGoTo(s);
		return 0;
	}

	private skip(s: B.Statement): number {
		this.st.lead(s);
		this.st.ctx.comments.reached(s.loc?.end.line ?? 0);
		return 1;
	}

	/** The state a `returns.push('returnN')` statement saves, if it is one. */
	private pushed(s: B.Statement): string | null {
		if (s.type !== 'ExpressionStatement' || s.expression.type !== 'CallExpression') return null;
		const c = s.expression.callee;
		const arg = s.expression.arguments[0];
		if (
			c.type === 'MemberExpression' &&
			c.object.type === 'Identifier' &&
			c.object.name === this.names.returns &&
			arg?.type === 'StringLiteral'
		)
			return arg.value;
		return null;
	}

	/** `switch (CLng(x)) { case 1: state = 'A'; continue machine; ... }` is `On x GoTo A, ...`. */
	private onGoTo(s: B.SwitchStatement): number {
		const d = s.discriminant;
		if (
			d.type !== 'CallExpression' ||
			this.st.x.calls.helperName(d.callee) !== 'CLng' ||
			!d.arguments[0]
		)
			return 0;
		const labels: string[] = [];
		let gosub = false;
		for (const c of s.cases) {
			const body =
				c.consequent.length === 1 && c.consequent[0]?.type === 'BlockStatement'
					? c.consequent[0].body
					: c.consequent;
			const offset = this.pushed(body[0] as B.Statement) ? 1 : 0;
			gosub ||= offset === 1;
			const go = assigns(body[offset], this.names.state);
			if (go?.type !== 'StringLiteral' || !isContinue(body[offset + 1])) return 0;
			labels.push(go.value);
		}
		this.st.line(
			s,
			`On ${this.st.x.text(d.arguments[0] as B.Expression)} ${gosub ? 'GoSub' : 'GoTo'} ${labels.join(', ')}`,
		);
		return 1;
	}

	/** The machine loop: each case is a label and its statements. */
	write(s: B.LabeledStatement): void {
		const loop = s.body as B.ForStatement;
		const inner = loop.body.type === 'BlockStatement' ? loop.body.body : [loop.body];
		const tryBlock = inner[0]?.type === 'TryStatement' ? inner[0].block.body : inner;
		const sw = tryBlock.find((x): x is B.SwitchStatement => x.type === 'SwitchStatement');
		if (!sw) {
			this.st.ctx.unsupported(
				s,
				'This labelled loop is not the state machine the translator writes',
			);
			return;
		}
		this.collectSynthetic(sw);
		this.st.ctx.comments.reached(sw.loc?.start.line ?? 0);
		for (const c of sw.cases) {
			const name = c.test?.type === 'StringLiteral' ? c.test.value : null;
			if (name && name !== 'start' && !this.synthetic.has(name)) {
				this.st.w.line(/^\d+$/.test(name) ? name : `${name}:`, true);
			}
			const body =
				c.consequent.length === 1 && c.consequent[0]?.type === 'BlockStatement'
					? c.consequent[0].body
					: c.consequent;
			this.st.list(body, false, c.loc?.end.line);
		}
		this.st.ctx.comments.within(s.loc?.end.line ?? 0);
		this.st.ctx.comments.reached(s.loc?.end.line ?? 0);
	}

	private collectSynthetic(sw: B.SwitchStatement): void {
		const visit = (n: unknown): void => {
			if (!n || typeof n !== 'object') return;
			if (Array.isArray(n)) return n.forEach(visit);
			const node = n as B.Node;
			if ('type' in node && node.type === 'ExpressionStatement') {
				const p = this.pushed(node);
				if (p) this.synthetic.add(p);
			}
			for (const [k, v] of Object.entries(node)) if (k !== 'loc') visit(v);
		};
		visit(sw);
	}
}
