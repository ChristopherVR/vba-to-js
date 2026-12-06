// Prints a TypeScript syntax tree as formatted source: tab indentation, single quotes, a
// semicolon after each statement, braces on every block, and the comments and blank lines the
// tree carries. Statements with a VBA position are recorded for the source map.
import type { ClassMember, IfStmt, Param, SourceAt, Stmt } from './ast';
import { printExpr, printParams } from './expressions';
import { encodeSourceMap, type SourceMapV3 } from './sourcemap';
import { CodeWriter } from './writer';

export interface PrintResult {
	readonly code: string;
	readonly map: SourceMapV3;
}

const end = (s: { readonly trailing?: string | undefined }): string =>
	s.trailing !== undefined ? ` //${s.trailing}` : '';

const exported = (s: { readonly exported?: boolean | undefined }): string =>
	s.exported ? 'export ' : '';

export class TsPrinter {
	private readonly w = new CodeWriter();

	/** Prints a module; `file` and `source` name the generated and the VBA file in the map. */
	print(statements: readonly Stmt[], file: string, source: string): PrintResult {
		this.statements(statements);
		return { code: this.w.text(), map: encodeSourceMap(this.w.mappings, file, source) };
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
			case 'expr':
				this.w.line(`${printExpr(s.expr)};${end(s)}`, at);
				return;
			case 'var': {
				const type = s.type ? `: ${s.type}` : '';
				const init = s.init ? ` = ${printExpr(s.init, 2)}` : '';
				this.w.line(`${exported(s)}${s.keyword} ${s.name}${type}${init};${end(s)}`, at);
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
				this.block(`for (${printExpr(s.left)} of ${printExpr(s.right)})`, s.body, at);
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
				this.w.line(`return${s.value ? ` ${printExpr(s.value)}` : ''};${end(s)}`, at);
				return;
			case 'break':
			case 'continue':
				this.w.line(`${s.kind}${s.label ? ` ${s.label}` : ''};${end(s)}`, at);
				return;
			case 'throw':
				this.w.line(`throw ${printExpr(s.value)};${end(s)}`, at);
				return;
			case 'try':
				this.tryStatement(s);
				return;
			case 'block':
				this.block('', s.body, at);
				return;
			case 'labeled':
				this.w.line(`${s.label}:`, at);
				this.statement(s.body);
				return;
			case 'comment':
				this.w.line(`//${s.text}`, at);
				return;
			case 'blank':
				this.w.line('');
				return;
			case 'function':
				this.block(
					`${exported(s)}function ${s.name}(${printParams(s.params)})${s.returnType ? `: ${s.returnType}` : ''}`,
					s.body,
					at,
				);
				return;
			case 'class':
				this.classDeclaration(s);
				return;
			case 'typeAlias':
				this.w.line(`${exported(s)}type ${s.name} = ${s.type};${end(s)}`, at);
				return;
			case 'interface':
				this.w.line(`${exported(s)}interface ${s.name} {`, at);
				this.w.indent();
				for (const f of s.fields) this.w.line(`${f.name}: ${f.type};`);
				this.w.dedent();
				this.w.line('}');
				return;
			case 'enum':
				this.w.line(`${exported(s)}enum ${s.name} {`, at);
				this.w.indent();
				for (const m of s.members)
					this.w.line(`${m.name}${m.value ? ` = ${printExpr(m.value, 2)}` : ''},`);
				this.w.dedent();
				this.w.line('}');
				return;
			case 'import':
				this.importDeclaration(s);
				return;
		}
	}

	private ifStatement(s: IfStmt, keyword: string): void {
		this.w.line(
			`${keyword} (${printExpr(s.test)}) {${s.trailing !== undefined ? ` //${s.trailing}` : ''}`,
			s.at,
		);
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
			this.w.line(`} catch${s.param ? ` (${s.param})` : ''} {`);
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
		const impl = s.implements?.length ? ` implements ${s.implements.join(', ')}` : '';
		this.w.line(`${exported(s)}class ${s.name}${impl} {`, s.at);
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
				this.w.line(`//${m.text}`, m.at);
				return;
			case 'field': {
				const mods = `${m.access ? `${m.access} ` : ''}${m.readonly ? 'readonly ' : ''}`;
				const type = m.type ? `: ${m.type}` : '';
				const init = m.init ? ` = ${printExpr(m.init, 2)}` : '';
				this.w.line(`${mods}${m.name}${type}${init};${end(m)}`, m.at);
				return;
			}
			default: {
				const access = m.access ? `${m.access} ` : '';
				const head =
					m.kind === 'constructor'
						? 'constructor'
						: `${access}${m.kind === 'method' ? '' : `${m.kind} `}${m.name}`;
				const ret = m.returnType ? `: ${m.returnType}` : '';
				this.block(`${head}(${printParams(m.params as readonly Param[])})${ret}`, m.body, m.at);
			}
		}
	}

	private importDeclaration(s: Extract<Stmt, { kind: 'import' }>): void {
		if (s.namespace) {
			this.w.line(`import * as ${s.namespace} from '${s.from}';`);
			return;
		}
		const names = [
			...(s.types ?? []).map((t) => `type ${t}`),
			...s.names.map((n) => (n.alias ? `${n.name} as ${n.alias}` : n.name)),
		];
		if (names.length === 0) return;
		const one = `import { ${names.join(', ')} } from '${s.from}';`;
		if (one.length <= 100) {
			this.w.line(one);
			return;
		}
		this.w.line('import {');
		this.w.indent();
		for (const n of names) this.w.line(`${n},`);
		this.w.dedent();
		this.w.line(`} from '${s.from}';`);
	}
}
