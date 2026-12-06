// Translates a list of statements: each statement by its kind, with the comments before it, a
// comment trailing it on its line, and the blank lines between statements, so the output keeps
// the shape of the source. Every statement kind either translates or reports a diagnostic and
// becomes a `notTranslated(...)` call that raises error 445 when it runs.
import type { Statement } from 'vba-interpreter/lang';
import { PRAGMA } from '../bridge/names';
import type { SourceComment } from '../front/comments';
import { call, str, type Stmt } from '../ts/ast';
import { AssignTranslator } from './assign';
import { at, type ProcedureContext } from './context';
import { ControlTranslator } from './control';
import type { ExpressionTranslator } from './expressions';
import { MiscTranslator } from './misc';

/**
 * Why file statements stay VBA: they work on the program's table of open files, and `Open` and
 * `Close` may wait on the file system, which synchronous translated code cannot.
 */
const FILE_STATEMENT =
	'is not translated: file statements need a file table and may wait on the file system, which ' +
	'translated code cannot; it raises error 445. A compiled program (vba-to-js/compile) runs it ' +
	'over a platform';

/** How a diagnostic names a file statement kind. */
const FILE_STATEMENT_NAMES: Readonly<Record<string, string>> = {
	Input: 'Input #',
	LineInput: 'Line Input #',
	Print: 'Print #',
	Width: 'Width #',
	Write: 'Write #',
};

/** A comment as a TypeScript comment statement (`Rem` keeps its word). */
export const commentStmt = (c: SourceComment): Stmt => ({
	kind: 'comment',
	text: c.rem ? ` Rem${c.text}` : c.text,
	at: at(c.span),
});

export class BodyTranslator {
	readonly control: ControlTranslator;
	readonly assign: AssignTranslator;
	readonly misc: MiscTranslator;
	/** Set by the error-handling translator: how a statement is wrapped (Resume Next). */
	wrap: ((s: Statement, out: Stmt[]) => Stmt[]) | null = null;

	constructor(
		readonly x: ExpressionTranslator,
		readonly proc: ProcedureContext,
	) {
		this.control = new ControlTranslator(this);
		this.assign = new AssignTranslator(this);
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
				expr: call(this.x.helper('notTranslated'), [str(this.wholeText(s))]),
				at: at(s.span),
			},
		];
	}

	/**
	 * A statement's source text. The parser ends the span of some statements (`Seek #1, 3`,
	 * `Line Input #1, s`, `Width #1, 5`) before their last operand, so the text runs to the end of
	 * the furthest operand the statement holds.
	 */
	private wholeText(s: Statement): string {
		let end = s.span.end;
		for (const v of Object.values(s)) {
			const span = (v as { readonly span?: Statement['span'] } | null)?.span;
			if (span && span.end.offset > end.offset) end = span.end;
		}
		return this.x.sourceText({ span: { ...s.span, end } }).trim();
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
			else out.push(...this.statement(s));
			const trailing = this.ctx.comments.trailingOn(s.span.end.line);
			if (trailing) this.attachTrailing(out, trailing);
			line = s.span.end.line;
		}
		this.leading(endOffset, line, out);
		return out;
	}

	private attachTrailing(out: Stmt[], c: SourceComment): void {
		const last = out[out.length - 1];
		const text = c.rem ? ` Rem${c.text}` : c.text;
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
		const out = this.translate(s);
		return this.wrap ? this.wrap(s, out) : out;
	}

	private translate(s: Statement): Stmt[] {
		switch (s.kind) {
			case 'Assignment':
				return this.assign.assignment(s);
			case 'Call':
				return this.misc.callStatement(s);
			case 'If':
				return this.control.ifStatement(s);
			case 'SelectCase':
				return this.control.selectCase(s);
			case 'For':
				return this.control.forLoop(s);
			case 'ForEach':
				return this.control.forEach(s);
			case 'DoLoop':
				return this.control.doLoop(s);
			case 'While':
				return this.control.whileLoop(s);
			case 'With':
				return this.control.withBlock(s);
			case 'Exit':
				return this.control.exit(s);
			case 'ReDim':
				return this.assign.redim(s);
			case 'Erase':
				return this.assign.erase(s);
			case 'MidAssignment':
			case 'LSet':
			case 'RSet':
				return this.assign.stringStatement(s);
			case 'RaiseEvent':
				return this.misc.raiseEvent(s);
			case 'Print':
				return s.channel === 'debug'
					? this.misc.debugPrint(s)
					: this.untranslated(s, `Print # ${FILE_STATEMENT}`);
			case 'VariableDeclaration':
				return this.misc.declaration(s);
			case 'ConstDeclaration':
				return this.misc.constants(s);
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
						expr: call({ kind: 'member', object: this.x.helper('Err'), name: 'Raise' }, [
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
				return this.untranslated(s, `${FILE_STATEMENT_NAMES[s.kind] ?? s.kind} ${FILE_STATEMENT}`);
		}
	}
}
