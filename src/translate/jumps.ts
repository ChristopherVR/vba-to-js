// Labels, jumps and `On Error`, by the procedure's shape (see `shape.ts`). The body of a plain
// procedure is a list of statements; the classic handler becomes `try`/`catch`; other jumps
// between top-level labels use the state machine in `machine.ts`.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { PRAGMA } from '../bridge/names';
import { call, id, lit, member, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { at } from './context';
import { untested } from './lifetime';
import { StateMachine } from './machine';
import type { Shape } from './shape';

/** Statement kinds an `On Error Resume Next` wraps one by one. */
const WRAPPED = new Set([
	'Assignment',
	'Call',
	'ReDim',
	'Erase',
	'MidAssignment',
	'LSet',
	'RSet',
	'RaiseEvent',
	'Print',
	'Open',
	'Close',
	'Input',
	'LineInput',
	'Write',
	'Get',
	'Put',
	'Seek',
	'Lock',
	'Unlock',
	'Width',
	'Name',
	'Error',
]);

/** A `// @vba ...` comment that carries VBA the translation keeps for the way back. */
export const pragma = (text: string, s?: { readonly span: Statement['span'] }): Stmt => ({
	kind: 'comment',
	text: ` ${PRAGMA} ${text}`,
	at: s ? at(s.span) : undefined,
});

export class JumpTranslator {
	private machine: StateMachine | null = null;

	/** A numeric overflow here can branch to a handler or skip the rest of the statement. */
	get trapsErrors(): boolean {
		return !!this.body.wrap || this.shape.kind === 'handler' || !!this.errorFrame;
	}

	get errorFrame() {
		return this.machine?.errorFrame;
	}

	constructor(
		private readonly body: BodyTranslator,
		readonly shape: Shape,
	) {}

	private get x() {
		return this.body.x;
	}

	private error: string | undefined;
	private recovery: Expr[] = [];

	/** In a Resume Next region, a failed test continues at the first statement in its body. */
	condition(test: Expr): Expr {
		if (!this.body.wrap) return test;
		// What a failed test dropped terminates before the body too.
		const inner = untested(this.x, test);
		if (!inner) return this.resumed('resumeTest', test);
		return call(this.x.helper('tested'), [this.resumed('resumeTest', inner)]);
	}

	/** In a Resume Next region, a With block whose object fails is entered without one. */
	subject(e: Expression, subject: Expr): Expr {
		const safe = e.kind === 'Name' || e.kind === 'Me' || e.kind === 'New';
		return this.body.wrap && !safe ? this.resumed('resumeSubject', subject) : subject;
	}

	/** In a Resume Next region, a For Each whose collection fails runs its body once. */
	items(e: Expression, items: Expr, element?: Expr): Expr {
		const safe = e.kind === 'Name' && this.body.ctx.bound.binding(e)?.kind !== 'procedure';
		if (!this.body.wrap || safe) return items;
		const read = this.resumed('resumeItems', items);
		if (!element || read.kind !== 'call') return read;
		// The body runs once with the element as it is.
		const recover = read.args.length > 1 ? [] : [id('undefined')];
		return { ...read, args: [...read.args, ...recover, { kind: 'array', items: [element] }] };
	}

	private resumed(helper: string, body: Expr): Expr {
		return call(member(this.x.helper('Err'), helper), [
			{ kind: 'arrow', params: [], body },
			...this.recovery,
		]);
	}

	/** The `catch` parameter: `e`, unless a VBA name of the procedure is written that way. */
	private get errorName(): string {
		this.error ??= this.body.proc.fresh('e');
		return this.error;
	}

	private errCall(name: string): Stmt {
		return { kind: 'expr', expr: call(member(this.x.helper('Err'), name)) };
	}

	/** An `On Error` statement as what it does to `Err`. */
	private clearing(s: Statement, text: string): Stmt {
		return { ...this.errCall('Clear'), trailing: ` ${PRAGMA} ${text}`, at: at(s.span) } as Stmt;
	}

	/** The procedure body, laid out for its shape. */
	layout(statements: readonly Statement[], endOffset: number): Stmt[] {
		switch (this.shape.kind) {
			case 'handler':
				return this.handler(statements, endOffset, this.shape);
			case 'subroutines':
				return this.subroutines(statements, endOffset, this.shape);
			case 'machine':
				this.machine = new StateMachine(this.body, this.shape.handlers, this.shape.track);
				return this.machine.layout(statements, endOffset, this.shape.blocks);
			case 'broken':
				this.body.ctx.bag.error('unstructured', this.shape.reason, this.shape.span);
				return this.body.list(statements, endOffset);
			default:
				return this.body.list(statements, endOffset);
		}
	}

	/** `On Error GoTo H ... Exit Sub / H: ... [Resume L]` as try/catch. */
	private handler(
		statements: readonly Statement[],
		endOffset: number,
		shape: Extract<Shape, { kind: 'handler' }>,
	): Stmt[] {
		const { onError: k, handler: h, resume } = shape;
		const onError = statements[k] as Extract<Statement, { kind: 'OnError' }>;
		const exit = statements[h - 1] as Statement;
		const label = statements[h] as Extract<Statement, { kind: 'Label' }>;
		const regionEnd = resume >= 0 ? resume : h - 1;
		const offsetOf = (i: number): number => (statements[i] as Statement).span.start.offset;
		// `Exit Sub`, the label and `Resume` have no lines of their own: a `#If` block around one
		// of them cannot stand anywhere.
		const { comments } = this.body.ctx;
		comments.settleBetween(offsetOf(h - 1), offsetOf(h));
		if (resume >= 0 || shape.next) comments.settleBetween(offsetOf(statements.length - 1), endOffset);
		const out = this.body.list(statements.slice(0, k), offsetOf(k));
		const text = this.x.sourceText(onError).trim();
		// `Err.nextHandler` clears it itself.
		const clears =
			!shape.next &&
			(this.body.ctx.facts.inheritsErr.has(this.body.proc.procedure) || setsErr(statements, k));
		out.push(clears ? this.clearing(onError, text) : pragma(text, onError));
		this.body.wrap = null;
		if (shape.next) {
			const name = this.body.proc.fresh('recover');
			this.recovery = [id(name)];
			this.body.wrap = this.resumeNext;
			const protectedBody = this.body.list(
				statements.slice(k + 1, h - 1),
				offsetOf(h - 1),
				onError.span.end.line,
			);
			this.body.wrap = null;
			this.recovery = [];
			const recovery = this.body.list(
				statements.slice(h + 1, -1),
				endOffset,
				label.span.end.line,
			);
			out.push(
				{
					kind: 'var',
					keyword: 'const',
					name,
					init: call(member(this.x.helper('Err'), 'nextHandler'), [
						{ kind: 'arrow', params: [], body: [...this.body.endObjects(), ...recovery] },
					]),
					at: at(onError.span),
				},
				...protectedBody,
			);
			return out;
		}
		const region = this.body.list(
			statements.slice(k + 1, regionEnd),
			offsetOf(regionEnd),
			onError.span.end.line,
		);
		// Before the handler, as in the source: comments are handed out in that order.
		const cleanup =
			resume >= 0 ? this.body.list(statements.slice(resume, h - 1), exit.span.start.offset) : [];
		const handlerBody = statements.slice(h + 1, resume >= 0 ? -1 : undefined);
		const prefix = this.body.proc.exitPrefix;
		this.body.proc.exitPrefix = () => [this.errCall('Clear')];
		const handled = [
			{
				kind: 'expr',
				expr: call(member(this.x.helper('Err'), 'capture'), [id(this.errorName)]),
			} as Stmt,
			...this.body.endObjects(),
			...this.body.list(
				handlerBody,
				endOffset,
				label.span.end.line,
			),
		];
		this.body.proc.exitPrefix = prefix;
		if (!endsAbruptly(handled)) handled.push(this.errCall('Clear'));
		out.push({
			kind: 'try',
			block: region,
			param: this.errorName,
			handler: handled,
			at: at(onError.span),
		});
		out.push(...cleanup);
		return out;
	}

	/**
	 * GoSub targets as nested functions after the main code (as VBA writes them after `Exit Sub`):
	 * `GoSub Mix` is `Mix()`, `Return` is `return`.
	 */
	private subroutines(
		statements: readonly Statement[],
		endOffset: number,
		shape: Extract<Shape, { kind: 'subroutines' }>,
	): Stmt[] {
		this.subroutineNames = new Map();
		for (const { label } of shape.sections) {
			const l = statements[label] as Extract<Statement, { kind: 'Label' }>;
			this.subroutineNames.set(l.label.name.toLowerCase(), this.body.proc.fresh(l.label.name));
		}
		for (const sym of this.body.proc.procedure.locals) this.body.proc.hoisted.add(sym);
		const first = shape.sections[0]?.label ?? statements.length;
		const offsetOf = (i: number): number => statements[i]?.span.start.offset ?? endOffset;
		// The `Exit Sub` that keeps the main code out of the sections says nothing in TypeScript.
		const mainEnd = statements[first - 1]?.kind === 'Exit' ? first - 1 : first;
		const out = this.body.list(statements.slice(0, mainEnd), offsetOf(mainEnd));
		for (const { label, end } of shape.sections) {
			const l = statements[label] as Extract<Statement, { kind: 'Label' }>;
			const name = this.subroutineNames.get(l.label.name.toLowerCase()) as string;
			const prefix = this.body.proc.exitPrefix;
			const value = this.body.proc.returnValue;
			this.body.proc.returnValue = () => undefined;
			const inner = this.body.list(
				statements.slice(label + 1, end),
				offsetOf(end),
				l.span.end.line,
			);
			this.body.proc.returnValue = value;
			this.body.proc.exitPrefix = prefix;
			this.body.proc.trailer.push(
				{ kind: 'blank' },
				{ kind: 'function', name, params: [], body: inner, at: at(l.span) },
			);
		}
		return out;
	}

	/** The nested function of each GoSub target, by label. */
	private subroutineNames: Map<string, string> | null = null;

	private gosub(label: string): Stmt {
		const name = this.subroutineNames?.get(label.toLowerCase()) ?? label;
		return { kind: 'expr', expr: call(id(name)) };
	}

	/** Wraps a statement in `try`/`catch` while `On Error Resume Next` is in effect. */
	private readonly resumeNext = (s: Statement, out: Stmt[]): Stmt[] => {
		if (
			out.length === 0 ||
			(!WRAPPED.has(s.kind) &&
				!((s.kind === 'SelectCase' || s.kind === 'For') && this.recovery.length === 0))
		)
			return out;
		const capture: Stmt = {
			kind: 'expr',
			expr: call(member(this.x.helper('Err'), 'capture'), [id(this.errorName), ...this.recovery]),
		};
		const handler = [capture, ...this.leaving(s)];
		return [{ kind: 'try', block: out, param: this.errorName, handler, at: at(s.span) }];
	};

	/** `break` where the loop ends on the line of a statement that failed: Resume Next is past it. */
	private leaving(s: Statement): Stmt[] {
		const loops = this.body.ctx.leaves.get(s);
		const frame = loops && this.body.proc.breakables.at(-loops);
		if (!frame || frame === 'switch') return [];
		if (loops === 1) return [{ kind: 'break' }];
		frame.label ??= this.body.proc.label(frame.kind === 'For' ? 'for' : 'do');
		return [{ kind: 'break', label: frame.label }];
	}

	/** A label, jump, `On Error` or `Resume` statement met inside a body. */
	statement(s: Statement): Stmt[] {
		const text = this.x.sourceText(s).trim();
		if (s.kind === 'Label') return [pragma(`${s.label.name}${s.label.isLineNumber ? '' : ':'}`, s)];
		if (s.kind === 'OnError') {
			if (this.machine?.errorFrame) return this.machine.onError(s, text);
			if (s.action === 'resumeNext') this.body.wrap = this.resumeNext;
			if (s.action === 'disable') this.body.wrap = null;

			if (s.action === 'goto' && !this.machine)
				return this.body.untranslated(s, 'On Error GoTo in this position cannot be structured');
			return [this.clearing(s, text)];
		}
		if (this.machine) return this.machine.jump(s);
		if (this.subroutineNames) {
			if (s.kind === 'GoSub') return [{ ...this.gosub(s.label.name), at: at(s.span) } as Stmt];
			if (s.kind === 'Return') return [{ kind: 'return', at: at(s.span) }];
			if (s.kind === 'OnGoTo' && s.gosub) {
				const cases = s.labels.map((l, i) => ({
					tests: [lit(String(i + 1))],
					body: [this.gosub(l.name), { kind: 'break' } as Stmt],
				}));
				return [
					{
						kind: 'switch',
						subject: call(this.x.helper('onBranch'), [this.x.expr(s.selector)]),
						cases,
						at: at(s.span),
					},
				];
			}
		}
		return this.body.untranslated(s, `${text}: this jump cannot be structured`);
	}
}

/** Whether an `On Error Resume Next` before statement `end` may have left an error in Err. */
const setsErr = (statements: readonly Statement[], end: number): boolean =>
	statements.slice(0, end).some((s) => s.kind === 'OnError');

/** Whether a body's last statement leaves it. */
export function endsAbruptly(body: readonly Stmt[]): boolean {
	for (let i = body.length - 1; i >= 0; i--) {
		const s = body[i] as Stmt;
		if (s.kind === 'comment' || s.kind === 'blank') continue;
		return s.kind === 'return' || s.kind === 'break' || s.kind === 'continue' || s.kind === 'throw';
	}
	return false;
}
