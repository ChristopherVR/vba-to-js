// Translates a list of statements: each statement by its kind, with the comments before it, a
// comment trailing it on its line, and the blank lines between statements, so the output keeps
// the shape of the source. Every statement kind either translates or reports a diagnostic and
// becomes a `notTranslated(...)` call that raises error 445 when it runs.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { PRAGMA } from '../bridge/names';
import type { SourceComment } from '../front/comments';
import { call, exprStmt, str, type Expr, type Stmt } from '../ts/ast';
import { rootOf } from '../order/left-loops';
import { isHelper } from './held';
import { AssignTranslator } from './assign';
import { BLOCKS, commentStmt, commentText } from './comments';
import { StorageStatements } from './storage';
import { at, type ProcedureContext } from './context';
import { ControlTranslator } from './control';
import { LoopTranslator } from './loops';
import type { ExpressionTranslator } from './expressions';
import { MiscTranslator } from './misc';

import { fileStatement } from './files';

/** Statements that store nothing, or after which control does not go on to the next line. */
const SAME_OBJECTS = new Set<Statement['kind']>([
	'VariableDeclaration',
	'ConstDeclaration',
	'Label',
	'GoTo',
	'GoSub',
	'Return',
	'Exit',
	'Resume',
	'OnError',
	'End',
	'AttributeStatement',
]);

/** Whether what a statement itself writes to is a place JavaScript can assign to. */
function assignable(s: Stmt): boolean {
	if (s.kind === 'labeled') return assignable(s.body);
	let place: Expr | undefined;
	if (s.kind === 'expr') place = s.expr.kind === 'assign' ? s.expr.target : undefined;
	else if (s.kind === 'for') place = s.init?.kind === 'assign' ? s.init.target : undefined;
	else if (s.kind === 'forOf') place = s.left;
	return !place || ['id', 'member', 'index'].includes(place.kind);
}

export class BodyTranslator {
	readonly control: ControlTranslator;
	readonly loops: LoopTranslator;
	readonly assign: AssignTranslator;
	readonly storage: StorageStatements;
	readonly misc: MiscTranslator;
	/** Set by the error-handling translator: how a statement is wrapped (Resume Next). */
	wrap: ((s: Statement, out: Stmt[]) => Stmt[]) | null = null;

	constructor(
		readonly x: ExpressionTranslator,
		readonly proc: ProcedureContext,
	) {
		this.control = new ControlTranslator(this);
		this.loops = new LoopTranslator(this);
		this.assign = new AssignTranslator(this);
		this.storage = new StorageStatements(this);
		this.misc = new MiscTranslator(this);
	}

	get ctx() {
		return this.x.ctx;
	}

	/** Reports a statement with no translation and returns the code that raises 445 for it. */
	untranslated(s: Statement, why: string): Stmt[] {
		this.ctx.bag.warning('unsupported', why, s.span);
		return [
			{
				kind: 'expr',
				expr: call(this.x.helper('notTranslated'), [str(this.x.sourceText(s).trim())]),
				at: at(s.span),
			},
		];
	}

	/** The comments that lead a statement starting at `offset`, with a blank line where one was. */
	leading(offset: number, previousLine: number, out: Stmt[]): void {
		for (const c of this.ctx.comments.before(offset)) {
			if (previousLine > 0 && this.ctx.comments.blankBetween(previousLine, c.span.start.line)) {
				out.push({ kind: 'blank' });
			}
			out.push(commentStmt(c));
			previousLine = c.span.end.line;
		}
	}

	/**
	 * A list of statements; `endOffset` is where the enclosing block ends, so the comments before
	 * it are written inside the block.
	 */
	list(statements: readonly Statement[], endOffset: number, previous = 0): Stmt[] {
		const out: Stmt[] = [];
		let line = previous;
		for (let i = 0; i < statements.length; i++) {
			const s = statements[i] as Statement;
			const before = out.length;
			this.leading(s.span.start.offset, line, out);
			const first = out.length > before ? out[before] : undefined;
			const startLine =
				first && first.kind === 'comment' && first.at ? first.at.line : s.span.start.line;
			if (line > 0 && this.ctx.comments.blankBetween(line, startLine))
				out.splice(before, 0, { kind: 'blank' });
			const skip = this.proc.direct ? this.proc.direct.returnAt(statements, i, out, this) : 0;
			if (skip > 0) i += skip - 1;
			else {
				const body = 'body' in s && s.kind in BLOCKS ? s.body : 'cases' in s ? s.cases : null;
				const heading =
					body && this.ctx.comments.heading(body[0]?.span.start.offset ?? s.span.end.offset);
				const made = this.statement(s);
				if (heading) this.attachHeading(made, heading, s);
				out.push(...made);
			}
			const trailing = this.ctx.comments.trailingOn(s.span.end.line);
			if (trailing) this.attachTrailing(out, trailing);
			line = s.span.end.line;
		}
		this.leading(endOffset, line, out);
		return out;
	}

	/** The comment on the header line of a block with `body`, which ends at `end`. */
	heading(body: readonly Statement[], end: number): SourceComment | undefined {
		return this.ctx.comments.heading(Math.min(body[0]?.span.start.offset ?? end, end));
	}

	/** Where the last branch before an `Else` ends: at the Else line, or at the end of the block. */
	elseStart(
		body: readonly Statement[],
		header: number,
		s: { readonly elseBody: readonly Statement[] | null; readonly span: Statement['span'] },
	): number {
		const end = s.span.end.offset;
		if (!s.elseBody) return end;
		const from = body.at(-1)?.span.end.offset ?? header;
		return this.ctx.comments.elseBefore(from, s.elseBody[0]?.span.start.offset ?? end);
	}

	/** The statements after `Else` or `Case Else`, and the comment beside that word. */
	elseList(
		body: readonly Statement[],
		s: { readonly span: Statement['span'] },
	): { readonly body: Stmt[]; readonly heading: string | undefined } {
		const end = s.span.end.offset;
		const heading = this.heading(body, end);
		return {
			body: this.list(body, end, body[0]?.span.start.line ?? 0),
			heading: heading && commentText(heading),
		};
	}

	/** Puts a header's comment on the block a statement became, or before what it became. */
	private attachHeading(made: Stmt[], c: SourceComment, s: Statement): void {
		const kinds = BLOCKS[s.kind] ?? [];
		for (let i = made.length - 1; i >= 0; i--) {
			const one = made[i] as Stmt;
			const inner = one.kind === 'labeled' ? one.body : one;
			if (!kinds.includes(inner.kind)) continue;
			const headed = { ...inner, heading: commentText(c) } as Stmt;
			made[i] = one.kind === 'labeled' ? { ...one, body: headed } : headed;
			return;
		}
		made.unshift(commentStmt(c));
	}

	/** Puts the comment on a statement's last line after what it became. */
	attachTrailing(out: Stmt[], c: SourceComment): void {
		const last = out[out.length - 1];
		const text = commentText(c);
		if (
			last &&
			last.kind !== 'blank' &&
			last.kind !== 'comment' &&
			!('trailing' in last && last.trailing)
		) {
			out[out.length - 1] = { ...last, trailing: text } as Stmt;
		} else {
			out.push(commentStmt(c));
		}
	}

	/** One statement (several TypeScript statements, or none). */
	statement(s: Statement): Stmt[] {
		const ordered = this.x.order.statement(s, () => this.translate(s));
		// `Set Kept.S(Drop()) = v(0)`: the array of the element is locked while the rest runs.
		const translated = s.kind === 'Assignment' ? this.whileLent(s.value, ordered) : ordered;
		const out = translated.every(assignable)
			? translated
			: this.untranslated(
					s,
					'This statement writes to a variable, an array element or a field: its target is a call',
				);
		const ended = out.length && !SAME_OBJECTS.has(s.kind) ? this.endObjects() : [];
		return [...(this.wrap ? this.wrap(s, out) : out), ...ended];
	}

	/** Ends a statement of a procedure that counts objects: what it dropped terminates. */
	endObjects(): Stmt[] {
		return this.proc.objectSlots ? [exprStmt(call(this.x.helper('syncObjects')))] : [];
	}

	/** `v = unlocked(v, value)`: a store while a For Each walks the array in `target` raises 10. */
	unlocked(node: Statement | Expression, target: Expression, out: Stmt[]): Stmt[] {
		if (!this.ctx.facts.lockedStores.has(node)) return out;
		const { bound } = this.ctx;
		// An array that is given itself stays as it is.
		const same =
			node.kind === 'Assignment' &&
			bound.typeOf(target).kind === 'array' &&
			rootOf(bound, node.value) === rootOf(bound, target);
		const checked = (value: Expr): Expr =>
			call(this.x.helper('unlocked'), [this.x.expr(target), same ? this.x.expr(target) : value]);
		return out.map((s) => {
			if (s.kind !== 'expr') return s;
			const { expr } = s;
			if (expr.kind === 'assign') return { ...s, expr: { ...expr, value: checked(expr.value) } };
			// The setter of a variable of another module, or the store of an element.
			if (expr.kind !== 'call') return s;
			if (expr.args.length !== 1 && !isHelper(this.x, expr, 'vbStoreArray')) return s;
			const [value, ...rest] = expr.args;
			return { ...s, expr: { ...expr, args: [checked(value as Expr), ...rest] } };
		});
	}

	private whileLent(value: Expression, out: Stmt[]): Stmt[] {
		return out.map((s) =>
			s.kind === 'expr' ? { ...s, expr: this.x.calls.args.withLocks([value], s.expr) } : s,
		);
	}

	private translate(s: Statement): Stmt[] {
		switch (s.kind) {
			case 'Assignment':
				return this.unlocked(s, s.target, this.assign.assignment(s));
			case 'Call':
				return this.misc.callStatement(s);
			case 'If':
				return this.control.ifStatement(s);
			case 'SelectCase':
				return this.control.selectCase(s);
			case 'For':
				return this.loops.forLoop(s);
			case 'ForEach':
				return this.loops.forEach(s);
			case 'DoLoop':
				return this.loops.doLoop(s);
			case 'While':
				return this.loops.whileLoop(s);
			case 'With':
				return this.control.withBlock(s);
			case 'Exit':
				return this.control.exit(s);
			case 'ReDim':
				return this.storage.redim(s);
			case 'Erase':
				return this.storage.erase(s);
			case 'MidAssignment':
			case 'LSet':
			case 'RSet':
				return this.storage.stringStatement(s);
			case 'RaiseEvent':
				return this.misc.raiseEvent(s);
			case 'Print':
				return this.misc.debugPrint(s);
			case 'VariableDeclaration':
				return this.misc.declaration(s);
			case 'ConstDeclaration':
				return this.proc.hoistConstants ? [] : this.misc.constants(s);
			case 'AttributeStatement':
				return [
					{ kind: 'comment', text: ` ${PRAGMA} ${this.x.sourceText(s).trim()}`, at: at(s.span) },
				];
			case 'Stop':
				return [{ kind: 'expr', expr: { kind: 'id', name: 'debugger' }, at: at(s.span) }];
			case 'End':
				return [{ kind: 'expr', expr: call(this.x.helper('End')), at: at(s.span) }];
			case 'Error':
				return [
					{
						kind: 'expr',
						expr: call({ kind: 'member', object: this.x.helper('Err'), name: 'raiseStatement' }, [
							this.x.long(s.number),
						]),
						at: at(s.span),
					},
				];
			case 'Label':
			case 'GoTo':
			case 'GoSub':
			case 'Return':
			case 'OnGoTo':
			case 'OnError':
			case 'Resume':
				return this.proc.jumps.statement(s);
			case 'InvalidStatement':
				return this.untranslated(s, 'This statement could not be parsed');
			default:
				return fileStatement(this, s);
		}
	}
}
