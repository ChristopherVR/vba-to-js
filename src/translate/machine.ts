// A procedure whose jumps do not fit structured statements, as a readable state machine: one
// `case` per top-level label (and one after each `GoSub`), falling through like the VBA lines do;
// `GoTo L` is `state = 'L'; continue machine;`. With `On Error GoTo`, the switch runs in a `try`
// whose `catch` moves to the handler's case:
//
//   let state = 'start';
//   machine: for (;;) {
//     switch (state) {
//       case 'start':
//         ...
//       case 'Retry':
//         ...
//     }
//     break;
//   }
import type { Statement } from 'vba-interpreter/lang';
import { PRAGMA } from '../bridge/names';
import {
	assign,
	call,
	id,
	lit,
	member,
	str,
	type Expr,
	type Stmt,
	type SwitchCase,
} from '../ts/ast';
import type { BodyTranslator } from './body';
import { at } from './context';

const MACHINE = 'machine';

/** The machine's own variables, named so no VBA name of the procedure is spelled the same. */
interface MachineNames {
	readonly state: string;
	readonly returns: string;
	readonly frame: string;
	readonly error: string;
}

export class StateMachine {
	/** The case each `GoSub` returns to. */
	private readonly returnCase = new Map<Statement, string>();
	private gosubs = false;

	private readonly n: MachineNames;

	constructor(
		private readonly body: BodyTranslator,
		private readonly handlers: boolean,
		private readonly track: boolean,
	) {
		const fresh = (base: string): string => body.proc.fresh(base);
		this.n = {
			state: fresh('state'),
			returns: fresh('returns'),
			frame: fresh('errorFrame'),
			error: fresh('e'),
		};
	}

	/** `state = to; continue machine;`. */
	private go(to: Expr): Stmt[] {
		return [
			{ kind: 'expr', expr: assign(id(this.n.state), to) },
			{ kind: 'continue', label: MACHINE },
		];
	}

	private get x() {
		return this.body.x;
	}

	get errorFrame(): Expr | undefined {
		return this.handlers ? id(this.n.frame) : undefined;
	}

	private frameCall(name: string, ...args: Expr[]): Expr {
		return call(member(id(this.n.frame), name), args);
	}

	private frameStatement(name: string, ...args: Expr[]): Stmt {
		return { kind: 'expr', expr: this.frameCall(name, ...args) };
	}

	layout(statements: readonly Statement[], endOffset: number): Stmt[] {
		// Every local is declared before the loop: a jump may skip a case's declarations.
		for (const sym of this.body.proc.procedure.locals) this.body.proc.hoisted.add(sym);
		if (this.handlers) this.body.proc.exitPrefix = () => [this.frameStatement('leave')];
		const segments: { name: string; from: number; at: Statement | undefined }[] = [];
		let n = 0;
		statements.forEach((s, i) => {
			if (s.kind === 'Label') segments.push({ name: s.label.name, from: i + 1, at: s });
			else if (this.track) segments.push({ name: '@' + i, from: i, at: s });
			else if (i === 0) segments.push({ name: 'start', from: 0, at: s });
			if (s.kind === 'GoSub' || (s.kind === 'OnGoTo' && s.gosub)) {
				const name = `return${++n}`;
				this.returnCase.set(s, name);
				this.gosubs = true;
				segments.push({ name, from: i + 1, at: undefined });
			}
		});
		const cases: SwitchCase[] = segments.map((seg, i) => {
			const next = segments[i + 1];
			const to = next ? (next.at?.kind === 'Label' ? next.from - 1 : next.from) : statements.length;
			const end =
				to < statements.length ? (statements[to] as Statement).span.start.offset : endOffset;
			const line = seg.at?.span.end.line ?? 0;
			const body = this.body.list(statements.slice(seg.from, to), end, line);
			if (this.handlers && seg.at?.kind === 'Label' && seg.at.label.isLineNumber) {
				body.unshift(this.frameStatement('line', lit(String(Number(seg.name)))));
			}
			if (this.track && seg.name.startsWith('@') && body.length) {
				body.unshift(this.frameStatement('at', str(seg.name), str(next?.name ?? '@end')));
			}
			return {
				tests: [str(seg.name)],
				body,
			};
		});
		const first = segments[0]?.name ?? 'start';
		const decls: Stmt[] = [
			{ kind: 'var', keyword: 'let', name: this.n.state, type: 'string', init: str(first) },
		];
		const frame = () => call(member(this.x.helper('Err'), 'frame'));
		if (this.handlers)
			decls.push({
				kind: 'var',
				keyword: 'const',
				name: this.n.frame,
				init: frame(),
			});
		if (this.gosubs)
			decls.push({
				kind: 'var',
				keyword: 'const',
				name: this.n.returns,
				init: call(member(this.errorFrame ?? frame(), 'returnStack')),
			});
		const machine: Stmt[] = [
			{ kind: 'switch', subject: id(this.n.state), cases },
			{ kind: 'break' },
		];
		if (!this.handlers) {
			return [...decls, { kind: 'labeled', label: MACHINE, body: { kind: 'for', body: machine } }];
		}
		const loop: Stmt = {
			kind: 'for',
			body: [
				{
					kind: 'try',
					block: machine,
					param: this.n.error,
					handler: [
						{
							kind: 'expr',
							expr: assign(id(this.n.state), this.frameCall('trap', id(this.n.error))),
						},
					],
				},
			],
		};
		return [
			...decls,
			{ kind: 'labeled', label: MACHINE, body: loop },
			this.frameStatement('leave'),
		];
	}

	/** The state changes of an On Error statement, with the original label spelling. */
	onError(s: Extract<Statement, { kind: 'OnError' }>, text: string): Stmt[] {
		const args = s.label ? [str(s.label.name)] : [];
		return [
			{
				kind: 'expr',
				expr: this.frameCall('onError', str(s.action), ...args),
				trailing: ' ' + PRAGMA + ' ' + text,
				at: at(s.span),
			},
		];
	}

	/** `GoTo`, `GoSub`, `Return`, `On x GoTo` and `Resume label`. */
	jump(s: Statement): Stmt[] {
		const where = at(s.span);
		switch (s.kind) {
			case 'GoTo':
				return located(this.go(str(s.label.name)), where);
			case 'GoSub':
				return located([this.push(s), ...this.go(str(s.label.name))], where);
			case 'Return':
				return located(this.go(call(this.x.helper('popReturn'), [id(this.n.returns)])), where);
			case 'Resume': {
				const args = s.label ? [str(s.label.name)] : [];
				return located(this.go(this.frameCall('resume', str(s.action), ...args)), where);
			}
			case 'OnGoTo': {
				const cases: SwitchCase[] = s.labels.map((l, i) => ({
					tests: [lit(String(i + 1))],
					body: [...(s.gosub ? [this.push(s)] : []), ...this.go(str(l.name))],
				}));
				return [
					{
						kind: 'switch',
						subject: call(this.x.helper('onBranch'), [this.x.expr(s.selector)]),
						cases,
						at: where,
					},
				];
			}
			default:
				break;
		}
		return this.body.untranslated(s, 'This jump cannot be structured');
	}

	private push(s: Statement): Stmt {
		const to = this.returnCase.get(s) ?? 'start';
		return { kind: 'expr', expr: call(member(id(this.n.returns), 'push'), [str(to)]) };
	}
}

/** Puts the VBA position on the first statement. */
function located(stmts: Stmt[], where: ReturnType<typeof at>): Stmt[] {
	const [first, ...rest] = stmts;
	return first ? [{ ...first, at: where } as Stmt, ...rest] : stmts;
}
