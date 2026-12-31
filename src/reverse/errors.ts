// Error handling on the way back. The translator writes two `try` shapes:
// - `On Error Resume Next` wraps each statement it covers in `try { s } catch (e) { Err.capture(e); }`;
//   the statement is written alone (the `On Error` line itself is the pragma before it).
// - `On Error GoTo Handler` is the pragma before a `try` whose `catch` holds the handler. The
//   `try` body is written in place, and the handler after the procedure's own statements, as
//   VBA has it: `Exit Sub`, `Handler:`, its statements, and `Resume Cleanup` when the handler
//   resumed at the label that follows the `try`.
// Any other `try` is written by the substitutes (substitutes/try.ts).
import type * as B from '@babel/types';
import type { StatementWriter } from './statements';

/** `Err.<name>(...)` as a statement. */
export function isErrCall(s: B.Statement | undefined, name: string, st: StatementWriter): boolean {
	if (s?.type !== 'ExpressionStatement' || s.expression.type !== 'CallExpression') return false;
	const callee = s.expression.callee;
	return (
		callee.type === 'MemberExpression' &&
		callee.object.type === 'Identifier' &&
		st.x.calls.helperName(callee.object) === 'Err' &&
		callee.property.type === 'Identifier' &&
		callee.property.name === name
	);
}

const LABEL = /^([A-Za-z][A-Za-z0-9_]*|\d+):?$/;

export class ErrorWriter {
	constructor(private readonly st: StatementWriter) {}

	/** The local callback in a handler which always resumes after the failed statement. */
	nextHandler(s: B.VariableDeclaration): boolean {
		const init = s.declarations[0]?.init;
		if (s.declarations.length !== 1 || init?.type !== 'CallExpression') return false;
		const c = init.callee;
		if (
			c.type !== 'MemberExpression' ||
			c.computed ||
			c.object.type !== 'Identifier' ||
			this.st.x.calls.helperName(c.object) !== 'Err' ||
			c.property.type !== 'Identifier' ||
			c.property.name !== 'nextHandler'
		)
			return false;
		const fn = init.arguments[0];
		if (
			fn?.type !== 'ArrowFunctionExpression' ||
			fn.body.type !== 'BlockStatement' ||
			fn.params.length
		)
			return false;
		this.st.lead(s);
		const pragma = this.st.lastPragma;
		const name = pragma && /^On Error GoTo ([A-Za-z][A-Za-z0-9_]*)$/i.exec(pragma.text)?.[1];
		if (!name || !pragma || pragma.line < (s.loc?.start.line ?? 0) - 1) return false;
		const end = s.loc?.end.line ?? 0;
		this.st.ctx.comments.within(end);
		this.regions.set(name, fn.body.loc);
		this.st.ctx.comments.reached(end);
		this.st.proc.handlers.push({ label: name, body: fn.body.body, resume: 'Next' });
		return true;
	}

	tryStatement(s: B.TryStatement, tail: boolean): void {
		// The comments before it first: an `On Error GoTo` pragma there names the handler.
		this.st.lead(s);
		const handler = s.handler;
		const catchBody = handler?.body.body ?? [];
		const [capture, leave] = catchBody;
		const captures = isErrCall(capture, 'capture', this.st);
		const capturesOnly =
			captures &&
			(catchBody.length === 1 ||
				(catchBody.length === 2 &&
					leave?.type === 'BreakStatement' &&
					!s.finalizer &&
					this.st.loops.leaves(leave)));
		const pragma = this.st.lastPragma;
		const goTo = pragma && /^On Error GoTo (\S+)$/i.exec(pragma.text);
		const start = s.loc?.start.line ?? 0;
		if (handler && !s.finalizer && goTo && pragma && pragma.line >= start - 1 && !capturesOnly) {
			this.handlerTry(s, goTo[1] as string);
			return;
		}
		if (handler && !s.finalizer && capturesOnly) {
			// A statement under `On Error Resume Next`.
			this.st.list(s.block.body, tail, s.block.loc?.end.line);
			this.st.ctx.comments.reached(s.loc?.end.line ?? 0);
			return;
		}
		this.st.x.sub.errors.tryStatement(s, tail);
	}

	private handlerTry(s: B.TryStatement, label: string): void {
		this.st.list(s.block.body, false, s.block.loc?.end.line);
		const end = s.loc?.end.line ?? 0;
		// Comments inside the catch belong to the handler: they are written there.
		this.st.ctx.comments.within(end);
		this.st.ctx.comments.reached(end);
		const next = this.st.ctx.comments.peek();
		const resume =
			next?.kind === 'pragma' && LABEL.test(next.text.trim()) && next.line === end + 1
				? next.text.trim().replace(/:$/, '')
				: null;
		let body = (s.handler?.body.body ?? []).filter(
			(x, i) => !(i === 0 && isErrCall(x, 'capture', this.st)),
		);
		if (isErrCall(body.at(-1), 'Clear', this.st)) body = body.slice(0, -1);
		this.st.proc.handlers.push({ label, body, resume });
		this.regions.set(label, s.handler?.body.loc);
	}

	/** Where each handler's body is, whose comments are written with it. */
	private readonly regions = new Map<string, B.Node['loc']>();

	/** Writes the handlers after the procedure's statements. */
	writeHandlers(): void {
		const proc = this.st.proc;
		for (const h of proc.handlers) {
			this.st.w.line(`Exit ${proc.exitKeyword}`);
			this.st.w.line(`${h.label}:`, true);
			const region = this.regions.get(h.label);
			const back = region ? this.st.ctx.comments.from(region.start.line) : null;
			proc.inHandler = true;
			try {
				this.st.list(h.body, !h.resume, region?.end.line);
			} finally {
				proc.inHandler = false;
				back?.();
			}
			if (h.resume) this.st.w.line(`Resume ${h.resume}`);
		}
	}
}
