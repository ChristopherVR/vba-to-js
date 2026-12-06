// Prints a JsProgram as JavaScript source. The output is plain strict-mode statements meant to be
// the body of `function ($) { ... }`; `SandboxLoader` wraps and evaluates it.
import type { JsFunction, JsProgram, JsStmt } from '../ir/nodes';
import { ExpressionPrinter } from './expr';
import { checkIdentifier } from './names';
import { CodeWriter } from './writer';

export class JsEmitter {
	private readonly exprs = new ExpressionPrinter((body) => this.inline(body));

	/** The whole program body, starting with the strict-mode directive. */
	emitProgram(program: JsProgram, header: readonly string[] = []): string {
		const w = new CodeWriter();
		w.line("'use strict';");
		for (const text of header) w.line(`// ${commentText(text)}`);
		for (const s of program.body) this.stmt(w, s);
		return w.toString();
	}

	/** One statement list on a single line (arrow function bodies). */
	private inline(body: readonly JsStmt[]): string {
		const w = new CodeWriter();
		for (const s of body) this.stmt(w, s);
		return w
			.toString()
			.split('\n')
			.map((l) => l.trim())
			.filter((l) => l !== '' && !l.startsWith('//'))
			.join(' ');
	}

	private stmt(w: CodeWriter, s: JsStmt): void {
		const e = (x: Parameters<ExpressionPrinter['print']>[0]): string => this.exprs.print(x);
		switch (s.k) {
			case 'expr':
				w.line(`${e(s.expr)};`);
				return;
			case 'let':
				w.line(`${s.kind} ${checkIdentifier(s.id.name)}${s.init ? ` = ${e(s.init)}` : ''};`);
				return;
			case 'if':
				w.block(`if (${e(s.test)}) {`, () => this.body(w, s.then), s.else ? '} else {' : '}');
				if (s.else) {
					w.indent();
					this.body(w, s.else);
					w.dedent().line('}');
				}
				return;
			case 'while': {
				const label = s.label ? `${checkIdentifier(s.label.name)}: ` : '';
				w.block(`${label}while (${e(s.test)}) {`, () => this.body(w, s.body));
				return;
			}
			case 'break':
			case 'continue':
				w.line(`${s.k}${s.label ? ` ${checkIdentifier(s.label.name)}` : ''};`);
				return;
			case 'return':
				w.line(s.value ? `return ${e(s.value)};` : 'return;');
				return;
			case 'throw':
				w.line(`throw ${e(s.value)};`);
				return;
			case 'try':
				this.tryStmt(w, s);
				return;
			case 'switch':
				w.block(`switch (${e(s.discriminant)}) {`, () => {
					for (const c of s.cases) {
						w.line(c.test ? `case ${e(c.test)}:` : 'default:');
						w.indent();
						this.body(w, c.body);
						w.dedent();
					}
				});
				return;
			case 'block':
				w.block('{', () => this.body(w, s.body));
				return;
			case 'function':
				this.fn(w, s.fn);
				return;
			case 'comment':
				w.line(`// ${commentText(s.text)}`);
				return;
		}
	}

	private tryStmt(w: CodeWriter, s: Extract<JsStmt, { k: 'try' }>): void {
		w.line('try {').indent();
		this.body(w, s.block);
		w.dedent();
		if (s.handler) {
			const param = s.param ? ` (${checkIdentifier(s.param.name)})` : '';
			w.line(`} catch${param} {`).indent();
			this.body(w, s.handler);
			w.dedent();
		}
		if (s.finalizer) {
			w.line('} finally {').indent();
			this.body(w, s.finalizer);
			w.dedent();
		}
		w.line('}');
	}

	private fn(w: CodeWriter, f: JsFunction): void {
		const params = f.params.map((p) => checkIdentifier(p.name));
		if (f.rest) params.push(`...${checkIdentifier(f.rest.name)}`);
		const head = `${f.async ? 'async ' : ''}function ${checkIdentifier(f.id.name)}(${params.join(', ')}) {`;
		w.block(head, () => this.body(w, f.body));
	}

	private body(w: CodeWriter, body: readonly JsStmt[]): void {
		for (const s of body) this.stmt(w, s);
	}
}

const LINE_BREAKS = new RegExp('[\r\n\u2028\u2029]+', 'g');

/** Comment text on one line, unable to end the comment or start a new line. */
export function commentText(text: string): string {
	return text.replace(LINE_BREAKS, ' ').replace(/[^\x20-\x7e]/g, '?');
}
