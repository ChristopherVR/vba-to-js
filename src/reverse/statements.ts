// Statements on the way back. `StatementWriter.list` walks a block in source order: the comments
// and blank lines before each statement, the statement (or a pattern of several, such as the
// bound constants before a `for`), and the comment trailing on its line. A `// @vba` pragma
// trailing on a statement replaces it (`Err.Clear(); // @vba On Error Resume Next` is the
// `On Error` line). Loops, `switch`, `try` and the simple statements have their own writers.
//
// A substitute may need statements before the one being written (its prelude): every line a
// statement writes from an expression goes through `emit`, which puts the prelude out first.
import type * as B from '@babel/types';
import type { VbaComment } from './comments';
import type { ProcedureContext } from './context';
import { ErrorWriter, isErrCall } from './errors';
import { ExpressionWriter } from './expressions';
import { onGoSub } from './gosub';
import { helperCall } from './lifetimes';
import { LoopWriter } from './loops';
import type { MachineWriter } from './machine';
import { SelectWriter } from './select';
import { SimpleWriter } from './simple';
import { declare, defaultStore, isConstant } from './variables';

const LABEL = /^(?:[A-Za-z][A-Za-z0-9_]*|\d+):$/;

/** The statements that end with a line of their own in VBA (`Next`, `End If`). */
const BLOCK = /^(If|For|ForOf|ForIn|While|DoWhile|Switch|Try|Block|Labeled)Statement$/;

export class StatementWriter {
	readonly x: ExpressionWriter;
	readonly loops = new LoopWriter(this);
	readonly select = new SelectWriter(this);
	readonly errors = new ErrorWriter(this);
	readonly simple = new SimpleWriter(this);
	/** Hoisted declarations with a marker in their original block. */
	readonly nestedStatics = new Map<string, string>();
	/** The last pragma written and its line (an `On Error GoTo` before a `try` names its handler). */
	lastPragma: { text: string; line: number } | null = null;
	/** The state machine of the procedure, when it has one. */
	machine: MachineWriter | null = null;
	/** How deep in nested blocks the writer is (0: the procedure's own statements). */
	private depth = 0;

	constructor(readonly proc: ProcedureContext) {
		this.x = new ExpressionWriter(proc, this);
	}

	get ctx() {
		return this.proc.module;
	}

	get w() {
		return this.ctx.writer;
	}

	/** Writes the prelude the substitutes left for the statement being written. */
	flush(): void {
		if (this.proc.prelude.length === 0) return;
		const lines = this.proc.prelude;
		this.proc.prelude = [];
		this.w.replay(lines);
	}

	/** Writes a line whose text came from expressions: their prelude first. */
	emit(text: string, atColumnOne = false): void {
		this.flush();
		this.w.line(text, atColumnOne);
	}

	/** Writes a label line (`Name:`) at column 1. */
	label(name: string): void {
		this.emit(`${name}:`, true);
	}

	/** Writes a comment or pragma line. */
	comment(c: VbaComment): void {
		if (this.ctx.comments.blankBefore(c.line)) this.w.blank();
		const declaration = this.nestedStatics.get(c.text);
		if (declaration) {
			this.w.line(declaration);
			this.nestedStatics.delete(c.text);
		} else if (c.kind === 'conditional') {
			this.w.conditional(c.text);
		} else if (c.kind === 'pragma') {
			this.w.line(c.text, LABEL.test(c.text.trim()));
			this.lastPragma = { text: c.text.trim(), line: c.endLine };
		} else this.w.comment(c.text);
		this.ctx.comments.reached(c.endLine);
	}

	/** The comments (and blank line) before a node. */
	lead(n: B.Node): void {
		const line = n.loc?.start.line ?? 0;
		for (const c of this.ctx.comments.before(line)) this.comment(c);
		if (this.ctx.comments.blankBefore(line)) this.w.blank();
	}

	/** The comments left inside a block before its closing line. */
	close(endLine: number): void {
		for (const c of this.ctx.comments.before(endLine)) this.comment(c);
		this.ctx.comments.reached(endLine);
	}

	/** The comment after the `{` on `line`, on the header just written; `first` is what the block starts with. */
	heading(line: number | undefined, first: B.Node | undefined): void {
		if (line !== undefined && first?.loc?.start.line !== line) this.beside(line);
	}

	/** The comment after the code on `line`, on the VBA line just written. */
	beside(line: number | undefined): void {
		if (line === undefined || this.ctx.comments.peekTrailing(line)?.kind !== 'comment') return;
		const c = this.ctx.comments.trailing(line);
		if (c) this.w.appendComment(c.text);
	}

	/** Writes the lines of a simple statement, with its trailing comment (a pragma replaces it). */
	line(n: B.Node, ...lines: string[]): void {
		this.lead(n);
		const end = n.loc?.end.line ?? 0;
		const trailing = this.ctx.comments.trailing(end);
		this.flush();
		if (trailing?.kind === 'pragma') {
			this.w.line(trailing.text);
			this.lastPragma = { text: trailing.text.trim(), line: end };
		} else {
			for (const l of lines) if (l !== '') this.w.line(l);
			if (trailing) this.w.appendComment(trailing.text);
		}
		this.ctx.comments.reached(end);
	}

	/** A block of statements; `tail` when the block ends the procedure. */
	list(stmts: readonly B.Statement[], tail: boolean, endLine?: number): void {
		for (let i = 0; i < stmts.length;) {
			i += this.statement(stmts, i, tail);
			const last = stmts[i - 1];
			if (last && BLOCK.test(last.type)) this.beside(last.loc?.end.line);
		}
		if (endLine !== undefined) this.close(endLine);
	}

	/** Whether the statement being written is one of the procedure's own (not in a block). */
	get atTopLevelEnd(): boolean {
		return this.depth === 0;
	}

	/** Whether the statement being written is inside a loop body (VBA keeps locals across turns). */
	get inLoop(): boolean {
		return this.proc.callbacks > 0 || this.proc.loops.some((f) => f.kind !== 'Select');
	}

	/** A statement body (a block or a single statement) one level deeper, in its own scope. */
	body(s: B.Statement, tail: boolean, start?: () => void): void {
		if (s.type === 'BlockStatement') this.heading(s.loc?.start.line, s.body[0]);
		this.nested(() =>
			this.proc.scoped(() => {
				start?.();
				if (s.type === 'BlockStatement') this.list(s.body, tail, s.loc?.end.line);
				else this.list([s], tail);
			}),
		);
	}

	/** Writes `inner` one indentation level and one block deeper. */
	nested(inner: () => void): void {
		this.depth++;
		try {
			this.w.nested(inner);
		} finally {
			this.depth--;
		}
	}

	/** Writes `list[i]` (and what a pattern starting there takes); returns how many it took. */
	private statement(list: readonly B.Statement[], i: number, listTail: boolean): number {
		const s = list[i] as B.Statement;
		// `Err.Clear(); return;` in a handler is `Exit Sub` (leaving clears Err).
		if (
			this.proc.inHandler &&
			isErrCall(s, 'Clear', this) &&
			list[i + 1]?.type === 'ReturnStatement'
		) {
			this.lead(s);
			this.ctx.comments.reached(s.loc?.end.line ?? 0);
			return 1;
		}
		const pattern =
			(this.machine?.statement(list, i) ?? 0) ||
			this.loops.boundsBefore(list, i) ||
			this.select.selected(list, i, listTail);
		if (pattern > 0) return pattern;
		const tail = listTail && i === list.length - 1;
		switch (s.type) {
			case 'VariableDeclaration':
				if (this.errors.nextHandler(s)) return 1;
				this.declaration(s);
				return 1;
			case 'ExpressionStatement':
				// The end of a store into a Single, which the store says already.
				if (helperCall(s, this.ctx) === 'checkSingle') return 1;
				this.simple.expression(s);
				return 1;
			case 'IfStatement':
				this.lead(s);
				this.ifStatement(s, tail);
				this.ctx.comments.reached(s.loc?.end.line ?? 0);
				return 1;
			case 'BlockStatement':
				this.block(s, tail);
				return 1;
			case 'ReturnStatement':
				this.simple.returnStatement(s, tail);
				return 1;
			case 'BreakStatement':
			case 'ContinueStatement':
				this.line(s, ...this.loops.jump(s));
				return 1;
			case 'ForStatement':
			case 'ForOfStatement':
			case 'ForInStatement':
			case 'WhileStatement':
			case 'DoWhileStatement':
			case 'LabeledStatement':
				this.loops.loop(s, null);
				return 1;
			case 'SwitchStatement':
				if (!onGoSub(this, s)) this.select.switchStatement(s, tail);
				return 1;
			case 'TryStatement':
				this.errors.tryStatement(s, tail);
				return 1;
			case 'ThrowStatement':
				this.x.sub.errors.throwStatement(s);
				return 1;
			case 'EmptyStatement':
				return 1;
			default:
				this.x.sub.statement(s);
				return 1;
		}
	}

	/** `let` and `const` in a body: `Dim`, or `Const` for a constant value. */
	private declaration(s: B.VariableDeclaration): void {
		const lines: string[] = [];
		for (const [i, d] of s.declarations.entries()) {
			// What a declaration needs first must not run before the ones on its left.
			if (lines.length > 0 && this.x.order.declares(s.declarations.slice(0, i), d))
				this.x.before(() => {
					for (const l of lines.splice(0)) if (l !== '') this.emit(l);
				});
			if (d.id.type !== 'Identifier') {
				this.x.sub.destructure.declaration(s, d, lines);
				continue;
			}
			if (this.x.sub.lambdas.env.declaration(s, d, lines)) continue;
			const isConst = s.kind === 'const' && !!d.init && isConstant(d.init, this.x);
			const r = declare('Dim', d, isConst, this.x, this.proc);
			lines.push(r.text);
			if (r.redim) lines.push(r.redim);
			if (r.assign) lines.push(r.assign);
			// VBA keeps a local's value from one turn of a loop to the next; TypeScript starts over.
			else if (!r.redim && !isConst && this.inLoop && this.ctx.handwritten)
				lines.push(defaultStore(this.x.name(d.id.name), this.x.kindOf(d.id)));
		}
		this.line(s, ...lines);
	}

	/** `If ... ElseIf ... Else ... End If`; a test that needs a prelude nests in the `Else`. */
	private ifStatement(s: B.IfStatement, tail: boolean, test?: string): void {
		this.emit(`If ${test ?? this.x.sub.conditional.test(s.test)} Then`);
		this.ctx.comments.reached(s.loc?.start.line ?? 0);
		this.body(s.consequent, tail);
		let alt = s.alternate;
		while (alt) {
			if (alt.type === 'IfStatement') {
				const test = this.x.sub.conditional.test(alt.test);
				if (this.proc.prelude.length > 0) {
					this.w.line('Else');
					const nested = alt;
					this.nested(() => this.ifStatement(nested, tail, test));
					break;
				}
				this.w.line(`ElseIf ${test} Then`);
				this.body(alt.consequent, tail);
				alt = alt.alternate;
			} else {
				this.w.line('Else');
				this.body(alt, tail);
				alt = null;
			}
		}
		this.w.line('End If');
	}

	/**
	 * A block: `{ const alias = subject; ... }` is a `With` (the translator's shape for a subject
	 * that must be evaluated once); any other block's statements are written in place.
	 */
	private block(s: B.BlockStatement, tail: boolean): void {
		const first = s.body[0];
		const d =
			first?.type === 'VariableDeclaration' && first.kind === 'const'
				? first.declarations[0]
				: undefined;
		if (
			this.ctx.handwritten ||
			!d ||
			d.id.type !== 'Identifier' ||
			!d.init ||
			first?.type !== 'VariableDeclaration' ||
			first.declarations.length !== 1
		) {
			this.proc.scoped(() => this.list(s.body, tail, s.loc?.end.line));
			return;
		}
		this.lead(s);
		const type = this.x.kindOf(d.init);
		this.emit(`With ${this.x.text(d.init)}`);
		this.heading(s.loc?.start.line, first);
		this.ctx.comments.reached(first.loc?.end.line ?? 0);
		this.proc.withs.push(d.id.name);
		// (`Set .Area = Union(.Area, cell)`: the type of the field tells that it is a Set.)
		if (type) this.proc.subjects.set(d.id.name, type);
		try {
			this.nested(() => this.list(s.body.slice(1), false, s.loc?.end.line));
		} finally {
			this.proc.withs.pop();
			this.proc.subjects.delete(d.id.name);
		}
		this.w.line('End With');
	}
}
