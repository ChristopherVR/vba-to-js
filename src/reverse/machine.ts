// The translator's state machine on the way back. A procedure whose jumps it could not structure
// is a labelled `machine: for (;;) switch (state)` loop with one case per label; each case is a
// label line followed by its statements, and the state changes are the jumps again:
// `state = 'L'; continue machine;` is `GoTo L`, with `returns.push('returnN')` first it is
// `GoSub L` (the `returnN` cases are the points after a GoSub, not labels), `popReturn(returns)`
// is `Return`, and `handling = false; Err.Clear(); state = 'L'` is `Resume L`. The machine's own
// variables (`state`, `handler`, `handling`, `returns`, or `state2` and so on where a VBA name took
// the plain one) and the trap around the switch go away.
import type * as B from '@babel/types';
import type { ModuleContext } from './context';
import { isVbaKeyword } from '../bridge/vba-names';
import { isErrCall } from './errors';
import type { StatementWriter } from './statements';
import { MachineBlocks } from './machine-blocks';

const MACHINE = 'machine';
/** A VBA label name (a line number is digits). The states are written as labels. */
const LABEL = /^[A-Za-z][A-Za-z0-9_]*$/;
/** A machine variable: its role, and a number when the translator had to add one. */
const VARIABLE = /^(state|handler|handling|returns)\d*$/;

type Role = 'state' | 'handler' | 'handling' | 'returns';

/** Whether a statement list holds the translator's state machine. */
export function hasMachine(body: readonly B.Statement[]): boolean {
	return body.some((s) => isMachine(s));
}

/** A For Each cursor lives across handler jumps and is closed on every exit.
 * Only unwrap this exact cleanup around the generated machine. */
export function unwrapMachineCleanup(body: B.Statement[], ctx: ModuleContext): B.Statement[] {
	const flow = new Set<string>();
	return body.map((s) => {
		if (s.type === 'VariableDeclaration') {
			for (const d of s.declarations) {
				if (
					d.id.type === 'Identifier' &&
					d.init?.type === 'CallExpression' &&
					d.init.callee.type === 'Identifier' &&
					ctx.helpers.get(d.init.callee.name) === 'machineState'
				)
					flow.add(d.id.name);
			}
		}
		if (
			s.type !== 'TryStatement' ||
			s.handler ||
			s.finalizer?.body.length !== 1 ||
			s.block.body.length !== 1
		)
			return s;
		const loop = s.block.body[0];
		const end = s.finalizer.body[0];
		if (
			!loop ||
			!isMachine(loop) ||
			end?.type !== 'ExpressionStatement' ||
			end.expression.type !== 'CallExpression' ||
			end.expression.arguments.length
		)
			return s;
		const method = end.expression.callee;
		return method.type === 'MemberExpression' &&
			!method.computed &&
			method.object.type === 'Identifier' &&
			flow.has(method.object.name) &&
			method.property.type === 'Identifier' &&
			method.property.name === 'closeAll'
			? loop
			: s;
	});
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

function machineSwitch(s: B.LabeledStatement) {
	const loop = s.body as B.ForStatement;
	const inner = loop.body.type === 'BlockStatement' ? loop.body.body : [loop.body];
	const tryBlock = inner[0]?.type === 'TryStatement' ? inner[0].block.body : inner;
	return tryBlock.find((x): x is B.SwitchStatement => x.type === 'SwitchStatement');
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
	private frame: string | null = null;

	private frameMethod(expr: B.Node): string | null {
		if (expr.type !== 'CallExpression') return null;
		const c = expr.callee;
		return c.type === 'MemberExpression' &&
			!c.computed &&
			c.object.type === 'Identifier' &&
			c.object.name === this.frame &&
			c.property.type === 'Identifier'
			? c.property.name
			: null;
	}
	/** The name each machine variable has in this procedure, read from its declaration. */
	private readonly names: Record<Role, string> = {
		state: 'state',
		handler: 'handler',
		handling: 'handling',
		returns: 'returns',
	};

	private readonly explicit: boolean;
	private readonly subjects = new Set<string>();
	private flow: string | undefined;
	constructor(
		private readonly st: StatementWriter,
		body: readonly B.Statement[],
	) {
		const machine = body.find(isMachine);
		const sw = machine && machineSwitch(machine);
		this.explicit = !!sw && sw.cases.at(-1)?.test === null;
		if (sw?.discriminant.type === 'Identifier') this.names.state = sw.discriminant.name;
		for (const c of sw?.cases ?? []) {
			if (c.test?.type !== 'StringLiteral' || !/^@with(Record)?\d+$/.test(c.test.value)) continue;
			const statements =
				c.consequent.length === 1 && c.consequent[0]?.type === 'BlockStatement'
					? c.consequent[0].body
					: c.consequent;
			for (const s of statements) {
				if (
					s.type === 'ExpressionStatement' &&
					s.expression.type === 'AssignmentExpression' &&
					s.expression.left.type === 'Identifier' &&
					s.expression.left.name !== this.names.state
				)
					this.subjects.add(s.expression.left.name);
			}
		}
	}

	matches(s: B.Statement): boolean {
		return isMachine(s);
	}

	/** Statements of the machine to skip or rewrite; returns how many it took (0: none). */
	statement(list: readonly B.Statement[], i: number): number {
		const s = list[i] as B.Statement;
		if (s.type === 'VariableDeclaration' && s.declarations.length === 1) {
			const d = s.declarations[0];
			const c = d?.init?.type === 'CallExpression' && d.init.callee;
			if (this.explicit && d?.id.type === 'Identifier') {
				if (d.id.name === this.names.state) return this.skip(s);
				if (this.isUnset(d.init) && this.subjects.has(d.id.name)) return this.skip(s);
				if (
					c &&
					c.type === 'MemberExpression' &&
					!c.computed &&
					c.property.type === 'Identifier' &&
					c.property.name === 'returnStack'
				) {
					this.names.returns = d.id.name;
					return this.skip(s);
				}
			}
			if (c && d?.id.type === 'Identifier' && this.st.x.calls.helperName(c) === 'machineState') {
				this.flow = d.id.name;
				return this.skip(s);
			}
			if (
				c &&
				c.type === 'MemberExpression' &&
				!c.computed &&
				c.object.type === 'Identifier' &&
				this.st.x.calls.helperName(c.object) === 'Err' &&
				c.property.type === 'Identifier' &&
				c.property.name === 'frame' &&
				d?.id.type === 'Identifier'
			) {
				this.frame = d.id.name;
				return this.skip(s);
			}
		}
		if (s.type === 'ExpressionStatement') {
			const method = this.frameMethod(s.expression);
			if (method === 'at' || method === 'line' || method === 'leave') return this.skip(s);
			if (method === 'onError') {
				this.st.line(s);
				return 1;
			}
		}
		// The machine's variables and the `if (handling) Err.Clear()` after it.
		if (
			!this.explicit &&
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
		if (
			!this.explicit &&
			s.type === 'IfStatement' &&
			s.test.type === 'Identifier' &&
			s.test.name === n.handling
		)
			return this.skip(s);
		if (!this.explicit && assigns(s, n.handler)) return this.skip(s);
		const target = assigns(list[i + 1], n.state);
		if (!this.explicit && assigns(s, n.handling)) {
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
				this.jump(s, 'Resume', go);
				for (let k = 1; k <= 3; k++) this.st.ctx.comments.reached(list[i + k]?.loc?.end.line ?? 0);
				return 4;
			}
			return this.skip(s);
		}
		// `returns.push('returnN'); state = 'L'; continue machine` is `GoSub L`.
		const pushed = this.pushed(s);
		if (pushed && target?.type === 'StringLiteral' && isContinue(list[i + 2])) {
			this.jump(s, 'GoSub', target);
			this.st.ctx.comments.reached(list[i + 2]?.loc?.end.line ?? 0);
			return 3;
		}
		const go = assigns(s, n.state);
		if (go && isContinue(list[i + 1])) {
			if (go.type === 'StringLiteral') this.jump(s, 'GoTo', go);
			else if (go.type === 'CallExpression' && this.frameMethod(go) === 'resume') {
				const [action, label] = go.arguments;
				if (
					action?.type === 'StringLiteral' &&
					action.value === 'label' &&
					label?.type === 'StringLiteral'
				)
					this.jump(s, 'Resume', label);
				else
					this.st.line(
						s,
						action?.type === 'StringLiteral' && action.value === 'next' ? 'Resume Next' : 'Resume',
					);
			} else this.st.line(s, 'Return');
			this.st.ctx.comments.reached(list[i + 1]?.loc?.end.line ?? 0);
			return 2;
		}
		if (s.type === 'SwitchStatement') return this.onGoTo(s);
		return 0;
	}

	/** `GoTo L`, `GoSub L` or `Resume L`, when L is a label VBA can hold. */
	private jump(s: B.Statement, keyword: string, target: B.StringLiteral): void {
		const label = this.label(target);
		this.st.line(s, label ? `${keyword} ${label}` : `' (not converted: ${keyword})`);
	}

	/**
	 * A state as a VBA label: a name (letters, digits and `_`, from a letter, not a keyword) or a
	 * line number. Anything else is refused, since the label is written as code.
	 */
	private label(state: B.StringLiteral): string | null {
		const name = state.value;
		if ((LABEL.test(name) && !isVbaKeyword(name)) || /^\d{1,9}$/.test(name)) return name;
		this.st.ctx.unsupported(
			state,
			'This state is not a VBA label (a name of letters, digits and _, or a line number): name the state like a VBA label',
		);
		return null;
	}

	/** How a With subject is declared: `Nothing`, or no value (a record). */
	private isUnset(init: B.Expression | null | undefined): boolean {
		return (
			!init || (init.type === 'Identifier' && this.st.ctx.helpers.get(init.name) === 'Nothing')
		);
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

	/** A computed jump dispatch, including the CLng form used by older translations. */
	private onGoTo(s: B.SwitchStatement): number {
		const d = s.discriminant;
		if (d.type !== 'CallExpression' || !d.arguments[0]) return 0;
		const helper = this.st.x.calls.helperName(d.callee);
		if (helper !== 'onBranch' && helper !== 'CLng') return 0;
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
			const label = this.label(go);
			if (!label) return this.skip(s);
			labels.push(label);
		}
		this.st.line(
			s,
			`On ${this.st.x.text(d.arguments[0] as B.Expression)} ${gosub ? 'GoSub' : 'GoTo'} ${labels.join(', ')}`,
		);
		return 1;
	}

	/** The machine loop: each case is a label and its statements. */
	write(s: B.LabeledStatement): void {
		const sw = machineSwitch(s);
		if (!sw) {
			this.st.ctx.unsupported(
				s,
				'This labelled loop is not the state machine the translator writes',
			);
			return;
		}
		this.collectSynthetic(sw);
		this.st.ctx.comments.reached(sw.loc?.start.line ?? 0);
		const blocks = new MachineBlocks(this.st, this.names.state, this.flow);
		for (const [i, c] of sw.cases.entries()) {
			let body =
				c.consequent.length === 1 && c.consequent[0]?.type === 'BlockStatement'
					? c.consequent[0].body
					: c.consequent;
			if (
				!c.test &&
				body.length === 1 &&
				body[0]?.type === 'BreakStatement' &&
				body[0].label?.name === MACHINE
			)
				continue;
			const last = body.at(-1);
			const destination = assigns(body.at(-2), this.names.state);
			const next = sw.cases[i + 1]?.test;
			if (
				last?.type === 'BreakStatement' &&
				!last.label &&
				destination?.type === 'StringLiteral' &&
				destination.value === (next?.type === 'StringLiteral' ? next.value : '@end')
			)
				body = body.slice(0, -2);
			if (c.test?.type === 'StringLiteral' && c.test.value.startsWith('@')) {
				const at = body[0];
				const offset =
					at?.type === 'ExpressionStatement' && this.frameMethod(at.expression) === 'at' ? 1 : 0;
				if (blocks.write(c.test, body.slice(offset))) {
					this.st.ctx.comments.reached(c.loc?.end.line ?? 0);
					continue;
				}
			}
			if (
				c.test?.type === 'StringLiteral' &&
				(this.explicit || c.test.value !== 'start') &&
				!/^@\d+$/.test(c.test.value) &&
				!this.synthetic.has(c.test.value)
			) {
				const label = this.label(c.test);
				if (label) this.st.w.line(/^\d+$/.test(label) ? label : `${label}:`, true);
			}
			this.st.list(body, false, c.loc?.end.line);
		}
		blocks.finish(s);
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
