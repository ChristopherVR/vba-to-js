// Prints a TypeScript syntax tree as formatted source: tab indentation, single quotes, a
// semicolon after each statement, braces on every block, and the comments and blank lines the
// tree carries. Statements with a VBA position are recorded for the source map.
import type { ClassMember, IfStmt, Param, SourceAt, Stmt } from './ast';
import { printExpr, printParams } from './expressions';
import { binding, commentLines, modulePath, propertyKey, typeText } from './gate';
import { encodeSourceMap, type SourceMapV3 } from './sourcemap';
import { CodeWriter } from './writer';

export interface PrintResult {
	readonly code: string;
	readonly map: SourceMapV3;
}

interface Trailed {
	readonly trailing?: string | undefined;
}

const typed = (type: string | undefined): string => (type ? `: ${typeText(type)}` : '');

const exported = (s: { readonly exported?: boolean | undefined }): string =>
	s.exported ? 'export ' : '';

export class TsPrinter {
	private readonly w = new CodeWriter();

	/** Prints a module; `file` and `source` name the generated and the VBA file in the map. */
	print(statements: readonly Stmt[], file: string, source: string): PrintResult {
		this.statements(statements);
		return { code: this.w.text(), map: encodeSourceMap(this.w.mappings, file, source) };
	}

	/** A line, then the comment trailing it: its first line at the end, the rest below. */
	private line(text: string, s: Trailed, at?: SourceAt): void {
		if (s.trailing === undefined) {
			this.w.line(text, at);
			return;
		}
		const [first, ...rest] = commentLines(s.trailing);
		this.w.line(`${text} //${first}`, at);
		for (const more of rest) this.w.line(`//${more}`);
	}

	/** A comment, one `//` line per line of its text. */
	private comment(text: string, at?: SourceAt): void {
		for (const line of commentLines(text)) this.w.line(`//${line}`, at);
	}

	private statements(list: readonly Stmt[]): void {
		for (const s of list) this.statement(s);
	}

	/** `{`, the body indented, `}` and what follows it. */
	private block(head: string, body: readonly Stmt[], at?: SourceAt, tail = '}'): void {
		this.w.line(head === '' ? '{' : `${head} {`, at);
		this.w.indent();
		this.statements(body);
		this.w.trimBlank();
		this.w.dedent();
		this.w.line(tail);
	}

	private statement(s: Stmt): void {
		const at = 'at' in s ? s.at : undefined;
		switch (s.kind) {
			case 'moduleScope': {
				this.w.line(`const ${binding(s.name)} = {`);
				this.w.indent();
				for (const [key, kind] of s.members) {
					const name = binding(key);
					if (kind === 'procedure') {
						this.w.line(`${name},`);
						continue;
					}
					const value = name === 'value' ? 'newValue' : 'value';
					this.w.line(`get ${name}() { return ${name}; },`);
					this.w.line(`set ${name}(${value}) { ${name} = ${value}; },`);
				}
				this.w.dedent();
				this.w.line('};');
				return;
			}
			case 'expr':
				this.line(`${printExpr(s.expr)};`, s, at);
				return;
			case 'var': {
				const head = `${exported(s)}${s.keyword} ${binding(s.name)}${typed(s.type)}`;
				// A callback with a statement body (e.g. a Resume Next handler).
				if (s.init?.kind === 'call' && s.init.args.length === 1) {
					const fn = s.init.args[0];
					if (fn?.kind === 'arrow' && Array.isArray(fn.body)) {
						this.block(
							`${head} = ${printExpr(s.init.callee)}(${fn.async ? 'async ' : ''}(${printParams(fn.params)}) =>`,
							fn.body,
							at,
							'});',
						);
						return;
					}
				}
				const init = s.init ? ` = ${printExpr(s.init, 2)}` : '';
				this.line(`${head}${init};`, s, at);
				return;
			}
			case 'if':
				this.ifStatement(s, 'if');
				return;
			case 'for':
				this.block(
					s.init && s.test && s.update
						? `for (${printExpr(s.init)}; ${printExpr(s.test)}; ${printExpr(s.update)})`
						: 'for (;;)',
					s.body,
					at,
				);
				return;
			case 'forOf':
				this.block(
					`for ${s.await ? 'await ' : ''}(${printExpr(s.left)} of ${printExpr(s.right)})`,
					s.body,
					at,
				);
				return;
			case 'while':
				this.block(`while (${printExpr(s.test)})`, s.body, at);
				return;
			case 'doWhile':
				this.block('do', s.body, at, `} while (${printExpr(s.test)});`);
				return;
			case 'switch':
				this.switchStatement(s);
				return;
			case 'return':
				this.line(`return${s.value ? ` ${printExpr(s.value)}` : ''};`, s, at);
				return;
			case 'break':
			case 'continue':
				this.line(`${s.kind}${s.label ? ` ${binding(s.label)}` : ''};`, s, at);
				return;
			case 'throw':
				this.line(`throw ${printExpr(s.value)};`, s, at);
				return;
			case 'try':
				this.tryStatement(s);
				return;
			case 'block':
				this.block('', s.body, at);
				return;
			case 'labeled':
				this.w.line(`${binding(s.label)}:`, at);
				this.statement(s.body);
				return;
			case 'comment':
				this.comment(s.text, at);
				return;
			case 'blank':
				this.w.line('');
				return;
			case 'function':
				this.block(
					`${exported(s)}${s.async ? 'async ' : ''}function ${binding(s.name)}(${printParams(s.params)})${typed(s.returnType)}`,
					s.body,
					at,
				);
				return;
			case 'class':
				this.classDeclaration(s);
				return;
			case 'typeAlias':
				this.line(`${exported(s)}type ${binding(s.name)} = ${typeText(s.type)};`, s, at);
				return;
			case 'interface':
				this.w.line(`${exported(s)}interface ${binding(s.name)} {`, at);
				this.w.indent();
				for (const f of s.fields) this.w.line(`${propertyKey(f.name)}${typed(f.type)};`);
				this.w.dedent();
				this.w.line('}');
				return;
			case 'enum':
				this.w.line(`${exported(s)}enum ${binding(s.name)} {`, at);
				this.w.indent();
				for (const m of s.members)
					this.w.line(`${propertyKey(m.name)}${m.value ? ` = ${printExpr(m.value, 2)}` : ''},`);
				this.w.dedent();
				this.w.line('}');
				return;
			case 'import':
				this.importDeclaration(s);
				return;
		}
	}

	private ifStatement(s: IfStmt, keyword: string): void {
		this.line(`${keyword} (${printExpr(s.test)}) {`, s, s.at);
		this.w.indent();
		this.statements(s.then);
		this.w.trimBlank();
		this.w.dedent();
		const other = s.else;
		if (other === undefined) {
			this.w.line('}');
		} else if (!Array.isArray(other)) {
			this.ifStatement(other as IfStmt, '} else if');
		} else {
			this.w.line('} else {');
			this.w.indent();
			this.statements(other as readonly Stmt[]);
			this.w.trimBlank();
			this.w.dedent();
			this.w.line('}');
		}
	}

	private switchStatement(s: Extract<Stmt, { kind: 'switch' }>): void {
		this.w.line(`switch (${printExpr(s.subject)}) {`, s.at);
		this.w.indent();
		for (const c of s.cases) {
			if (c.tests.length === 0) this.w.line('default: {');
			else {
				c.tests.forEach((t, i) =>
					this.w.line(`case ${printExpr(t)}:${i === c.tests.length - 1 ? ' {' : ''}`),
				);
			}
			this.w.indent();
			this.statements(c.body);
			this.w.trimBlank();
			this.w.dedent();
			this.w.line('}');
		}
		this.w.dedent();
		this.w.line('}');
	}

	private tryStatement(s: Extract<Stmt, { kind: 'try' }>): void {
		this.w.line('try {', s.at);
		this.w.indent();
		this.statements(s.block);
		this.w.trimBlank();
		this.w.dedent();
		if (s.handler) {
			this.w.line(`} catch${s.param ? ` (${binding(s.param)})` : ''} {`);
			this.w.indent();
			this.statements(s.handler);
			this.w.trimBlank();
			this.w.dedent();
		}
		if (s.finalizer) {
			this.w.line('} finally {');
			this.w.indent();
			this.statements(s.finalizer);
			this.w.trimBlank();
			this.w.dedent();
		}
		this.w.line('}');
	}

	private classDeclaration(s: Extract<Stmt, { kind: 'class' }>): void {
		const base = s.extends ? ` extends ${typeText(s.extends)}` : '';
		const impl = s.implements?.length ? ` implements ${s.implements.map(typeText).join(', ')}` : '';
		this.w.line(`${exported(s)}class ${binding(s.name)}${base}${impl} {`, s.at);
		this.w.indent();
		for (const m of s.members) this.classMember(m);
		this.w.trimBlank();
		this.w.dedent();
		this.w.line('}');
	}

	private classMember(m: ClassMember): void {
		switch (m.kind) {
			case 'blank':
				this.w.line('');
				return;
			case 'comment':
				this.comment(m.text, m.at);
				return;
			case 'field': {
				const mods = `${m.access ? `${m.access} ` : ''}${m.static ? 'static ' : ''}${m.readonly ? 'readonly ' : ''}`;
				const init = m.init ? ` = ${printExpr(m.init, 2)}` : '';
				this.line(`${mods}${propertyKey(m.name, 'class')}${typed(m.type)}${init};`, m, m.at);
				return;
			}
			default: {
				const access = m.access ? `${m.access} ` : '';
				const head =
					m.kind === 'constructor'
						? 'constructor'
						: `${access}${m.async ? 'async ' : ''}${m.kind === 'method' ? '' : `${m.kind} `}${propertyKey(m.name, 'class')}`;
				this.block(
					`${head}(${printParams(m.params as readonly Param[])})${typed(m.returnType)}`,
					m.body,
					m.at,
				);
			}
		}
	}

	private importDeclaration(s: Extract<Stmt, { kind: 'import' }>): void {
		if (s.namespace) {
			this.w.line(`import * as ${binding(s.namespace)} from ${modulePath(s.from)};`);
			return;
		}
		const names = [
			...(s.types ?? []).map((t) => `type ${binding(t)}`),
			...s.names.map((n) =>
				n.alias
					? `${binding(n.name)} as ${binding(n.alias)}`
					: `${n.onlyType ? 'type ' : ''}${binding(n.name)}`,
			),
		];
		if (names.length === 0) return;
		const one = `import { ${names.join(', ')} } from ${modulePath(s.from)};`;
		if (one.length <= 100) {
			this.w.line(one);
			return;
		}
		this.w.line('import {');
		this.w.indent();
		for (const n of names) this.w.line(`${n},`);
		this.w.dedent();
		this.w.line(`} from ${modulePath(s.from)};`);
	}
}
