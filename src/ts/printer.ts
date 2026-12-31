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
	readonly heading?: string | undefined;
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
		this.ended(text, s.trailing, at);
	}

	private ended(text: string, comment: string | undefined, at?: SourceAt): void {
		if (comment === undefined) {
			this.w.line(text, at);
			return;
		}
		const [first, ...rest] = commentLines(comment);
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
	private block(
		head: string,
		body: readonly Stmt[],
		at?: SourceAt,
		s: Trailed = {},
		tail = '}',
	): void {
		this.ended(head === '' ? '{' : `${head} {`, s.heading, at);
		this.w.indent();
		this.statements(body);
		this.w.trimBlank();
		this.w.dedent();
		this.line(tail, s);
	}

	/** The lines of an interface or an enum, each with its comments. */
	private listed<T extends { readonly before?: readonly string[] | undefined } & Trailed>(
		s: Trailed & { readonly after?: readonly string[] | undefined },
		items: readonly T[],
		text: (item: T) => string,
	): void {
		this.w.indent();
		for (const item of items) {
			for (const c of item.before ?? []) this.comment(c);
			this.line(text(item), item);
		}
		for (const c of s.after ?? []) this.comment(c);
		this.w.dedent();
		this.line('}', s);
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
							s,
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
					s,
				);
				return;
			case 'forOf':
				this.block(
					`for ${s.await ? 'await ' : ''}(${printExpr(s.left)} of ${printExpr(s.right)})`,
					s.body,
					at,
					s,
				);
				return;
			case 'while':
				this.block(`while (${printExpr(s.test)})`, s.body, at, s);
				return;
			case 'doWhile':
				this.block('do', s.body, at, s, `} while (${printExpr(s.test)});`);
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
				this.block('', s.body, at, s);
				return;
			case 'labeled':
				this.w.line(`${binding(s.label)}:`, at);
				this.statement(s.trailing === undefined ? s.body : ({ ...s.body, trailing: s.trailing } as Stmt));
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
					s,
				);
				return;
			case 'class':
				this.classDeclaration(s);
				return;
			case 'exportList':
				this.w.line(`export { ${s.names.map(binding).join(', ')} };`);
				return;
			case 'typeAlias':
				this.line(`${exported(s)}type ${binding(s.name)} = ${typeText(s.type)};`, s, at);
				return;
			case 'interface':
				this.ended(`${exported(s)}interface ${binding(s.name)} {`, s.heading, at);
				this.listed(s, s.fields, (f) => `${propertyKey(f.name)}${typed(f.type)};`);
				return;
			case 'enum':
				this.ended(`${exported(s)}enum ${binding(s.name)} {`, s.heading, at);
				this.listed(
					s,
					s.members,
					(m) => `${propertyKey(m.name)}${m.value ? ` = ${printExpr(m.value, 2)}` : ''},`,
				);
				return;
			case 'import':
				this.importDeclaration(s);
				return;
		}
	}

	/** An `if`; the comment after the last `}` of the chain is the first one's. */
	private ifStatement(s: IfStmt, keyword: string, end: Trailed = s): void {
		this.ended(`${keyword} (${printExpr(s.test)}) {`, s.heading, s.at);
		this.w.indent();
		this.statements(s.then);
		this.w.trimBlank();
		this.w.dedent();
		const other = s.else;
		if (other === undefined) {
			this.line('}', end);
		} else if (!Array.isArray(other)) {
			this.ifStatement(other as IfStmt, '} else if', end);
		} else {
			this.ended('} else {', s.elseHeading);
			this.w.indent();
			this.statements(other as readonly Stmt[]);
			this.w.trimBlank();
			this.w.dedent();
			this.line('}', end);
		}
	}

	private switchStatement(s: Extract<Stmt, { kind: 'switch' }>): void {
		this.ended(`switch (${printExpr(s.subject)}) {`, s.heading, s.at);
		this.w.indent();
		for (const c of s.cases) {
			if (c.tests.length === 0) this.ended('default: {', c.heading);
			else {
				c.tests.forEach((t, i) => {
					const last = i === c.tests.length - 1;
					this.ended(`case ${printExpr(t)}:${last ? ' {' : ''}`, last ? c.heading : undefined);
				});
			}
			this.w.indent();
			this.statements(c.body);
			this.w.trimBlank();
			this.w.dedent();
			this.w.line('}');
		}
		this.w.dedent();
		this.line('}', s);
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
		this.line('}', s);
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
					m,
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
