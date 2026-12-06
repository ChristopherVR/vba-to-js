// One TypeScript file as one VBA module. The imports say what names mean (the helpers module is
// VBA's library, `./host` the host object, `./Other` another module); the header comes from the
// `// @vba` pragmas the translator kept (or is made for a hand-written file); then each top-level
// declaration in order: variables and constants, enums, interfaces (user-defined types), the
// class of a class module, and functions. What the translator added for TypeScript's sake (a
// record's `newX()` factory, a `let_X` setter, host type aliases) is left out.
import type * as B from '@babel/types';
import { PRAGMA, vbaIdentifier } from '../bridge/names';
import { ClassWriter } from './classes';
import { ProcedureContext, type ModuleContext, type ProcedureKind } from './context';
import { declarationOf } from './program-info';
import { functionKind, ProcedureWriter, type StaticLocal } from './procedures';
import { StatementWriter } from './statements';
import { declare, isConstant } from './variables';

const lower = (s: string): string => s.toLowerCase();

/** The type annotation of a declared name, if any. */
export const annotationOf = (n: B.Node): B.TSType | null =>
	'typeAnnotation' in n && n.typeAnnotation?.type === 'TSTypeAnnotation'
		? n.typeAnnotation.typeAnnotation
		: null;

/** The Property procedure each accessor prefix stands for. */
const PROPERTY_KINDS: Readonly<Record<string, string>> = {
	get: 'Property Get',
	let: 'Property Let',
	set: 'Property Set',
};

/** The module name a relative import names (`./ModB` is `ModB`). */
const moduleOf = (source: string): string => source.replace(/^.*\//, '').replace(/\.[jt]s$/, '');

export class ModuleWriter {
	/** The pseudo-procedure module-level expressions are written in. */
	private readonly top: ProcedureContext;
	private readonly st: StatementWriter;

	constructor(private readonly ctx: ModuleContext) {
		this.top = new ProcedureContext(ctx, 'Sub', ctx.info.name);
		this.st = new StatementWriter(this.top);
	}

	write(): void {
		const body = this.ctx.info.source.program?.body ?? [];
		this.imports(body);
		this.header();
		this.globals(body);
		const statics = this.statics(body);
		for (const s of body) {
			if (s.type === 'ImportDeclaration' || statics.hidden.has(s)) {
				this.skip(s);
				continue;
			}
			this.declaration(s, statics.of.get(s) ?? []);
		}
		for (const c of this.ctx.comments.rest()) this.st.comment(c);
	}

	private skip(s: B.Node): void {
		this.st.lead(s);
		this.ctx.comments.reached(s.loc?.end.line ?? 0);
	}

	private imports(body: readonly B.Statement[]): void {
		for (const s of body) {
			if (s.type !== 'ImportDeclaration') continue;
			const source = s.source.value;
			for (const sp of s.specifiers) {
				const local = sp.local.name;
				if (
					source === this.ctx.options.helpersModule ||
					source.endsWith('/helpers') ||
					source.endsWith('/helpers/index.ts') ||
					/(^|\/)vba-helpers(\.js)?$/.test(source)
				)
					this.ctx.helpers.set(
						local,
						sp.type === 'ImportSpecifier'
							? sp.imported.type === 'Identifier'
								? sp.imported.name
								: sp.imported.value
							: local,
					);
				else if (/(^|\/)host(\.[jt]s)?$/.test(source)) this.ctx.hosts.add(local);
				else if (source.startsWith('.')) {
					if (sp.type === 'ImportNamespaceSpecifier')
						this.ctx.namespaces.set(local, moduleOf(source));
					else {
						const imported =
							sp.type === 'ImportSpecifier'
								? sp.imported.type === 'Identifier'
									? sp.imported.name
									: sp.imported.value
								: 'default';
						this.ctx.imported.set(local, { module: moduleOf(source), name: imported });
					}
				} else this.ctx.unsupported(s, `Imports from ${source} have no VBA equivalent`);
			}
		}
	}

	/** The export header VBA needs when the file has no `Attribute VB_Name` pragma. */
	private header(): void {
		const comments = this.ctx.info.source.comments;
		if (comments.some((c) => new RegExp(`^ ?${PRAGMA} Attribute VB_Name`, 'i').test(c.value)))
			return;
		const w = this.ctx.writer;
		if (this.ctx.isClass) {
			w.line('VERSION 1.0 CLASS');
			w.line('BEGIN');
			w.line("  MultiUse = -1  'True");
			w.line('END');
		}
		w.line(`Attribute VB_Name = "${this.ctx.info.name}"`);
		if (this.ctx.isClass) {
			for (const a of [
				'VB_GlobalNameSpace = False',
				'VB_Creatable = False',
				'VB_PredeclaredId = False',
				'VB_Exposed = False',
			])
				w.line(`Attribute ${a}`);
		}
	}

	/** Registers module-level variables first: functions above them may use them. */
	private globals(body: readonly B.Statement[]): void {
		for (const s of body) {
			const d = declarationOf(s);
			if (d.type !== 'VariableDeclaration') continue;
			for (const v of d.declarations) {
				if (v.id.type !== 'Identifier') continue;
				const type = this.ctx.info.variables.get(lower(v.id.name));
				if (type)
					this.ctx.globals.set(lower(v.id.name), {
						vbaName: vbaIdentifier(v.id.name),
						type,
						ref: false,
						constant: d.kind === 'const',
					});
			}
		}
	}

	/** The translator's hoisted statics: `let F_x` right before `function F`. */
	private statics(body: readonly B.Statement[]): {
		hidden: Set<B.Statement>;
		of: Map<B.Statement, StaticLocal[]>;
	} {
		const hidden = new Set<B.Statement>();
		const of = new Map<B.Statement, StaticLocal[]>();
		body.forEach((s, i) => {
			const f = declarationOf(s);
			if (f.type !== 'FunctionDeclaration' || !f.id) return;
			const prefix = `${f.id.name}_`;
			const found: StaticLocal[] = [];
			for (let j = i - 1; j >= 0; j--) {
				const v = body[j] as B.Statement;
				if (
					v.type !== 'VariableDeclaration' ||
					v.kind !== 'let' ||
					!v.declarations.every((d) => d.id.type === 'Identifier' && d.id.name.startsWith(prefix))
				)
					break;
				const locals = v.declarations.map((d) => ({
					name: (d.id as B.Identifier).name,
					type: annotationOf(d.id),
				}));
				found.unshift(...locals);
				hidden.add(v);
			}
			if (found.length > 0) of.set(s, found);
		});
		return { hidden, of };
	}

	private declaration(s: B.Statement, statics: readonly StaticLocal[]): void {
		const exported = s.type === 'ExportNamedDeclaration';
		const d = declarationOf(s);
		const visibility = exported ? 'Public' : 'Private';
		switch (d.type) {
			case 'FunctionDeclaration': {
				if (!d.id || this.synthetic(d)) return this.skip(s);
				this.st.lead(s);
				// `get_X`/`let_X`/`set_X` functions are a standard module's Property procedures.
				const property = /^(get|let|set)_(.+)$/.exec(d.id.name);
				new ProcedureWriter(this.ctx).write({
					node: d,
					kind: property
						? (PROPERTY_KINDS[property[1] as string] as ProcedureKind)
						: functionKind(d, this.ctx),
					name: vbaIdentifier(property ? (property[2] as string) : d.id.name),
					visibility,
					statics,
				});
				return;
			}
			case 'VariableDeclaration':
				return this.variables(s, d, visibility);
			case 'TSEnumDeclaration':
				return this.enumeration(s, d, visibility);
			case 'TSInterfaceDeclaration':
				return new ClassWriter(this.ctx, this.st).record(
					s,
					d,
					visibility,
					this.factoryOf(d.id.name),
				);
			case 'ClassDeclaration':
				if (this.ctx.info.kind === 'class') return new ClassWriter(this.ctx, this.st).write(s, d);
				// A VBA class is a module of its own.
				this.st.lead(s);
				this.ctx.unsupported(
					s,
					`Class ${d.id?.name ?? ''} shares its file with other declarations: put each class in a file of its own`,
				);
				this.ctx.comments.reached(s.loc?.end.line ?? 0);
				return;
			case 'TSTypeAliasDeclaration':
			case 'EmptyStatement':
				return this.skip(s);
			default:
				this.st.lead(s);
				this.ctx.unsupported(s, `A top-level ${d.type} has no VBA equivalent`);
				this.ctx.comments.reached(s.loc?.end.line ?? 0);
		}
	}

	/** A function the translator wrote for TypeScript's sake: a record factory or a setter. */
	private synthetic(f: B.FunctionDeclaration): boolean {
		const name = f.id?.name ?? '';
		if (/^new[A-Z_]/.test(name) && this.ctx.program.records.has(lower(name.slice(3)))) return true;
		const setter = /^let_(.+)$/.exec(name);
		const only = f.body.body[0];
		return (
			!!setter &&
			f.body.body.length === 1 &&
			only?.type === 'ExpressionStatement' &&
			only.expression.type === 'AssignmentExpression' &&
			only.expression.left.type === 'Identifier' &&
			only.expression.left.name === setter[1]
		);
	}

	/** The `newX()` factory of record `X`, which holds the bounds of its array fields. */
	private factoryOf(name: string): B.ObjectExpression | null {
		for (const s of this.ctx.info.source.program?.body ?? []) {
			const f = declarationOf(s);
			if (f.type !== 'FunctionDeclaration' || f.id?.name !== `new${name}`) continue;
			const r = f.body.body.find((x): x is B.ReturnStatement => x.type === 'ReturnStatement');
			if (r?.argument?.type === 'ObjectExpression') return r.argument;
		}
		return null;
	}

	private variables(s: B.Statement, d: B.VariableDeclaration, visibility: string): void {
		const lines: string[] = [];
		for (const v of d.declarations) {
			if (v.id.type !== 'Identifier') {
				this.ctx.unsupported(v, 'Destructuring has no VBA equivalent');
				continue;
			}
			// `const X = declared('X')`: the Declare line is the pragma before it.
			if (
				v.init?.type === 'CallExpression' &&
				this.st.x.calls.helperName(v.init.callee) === 'declared'
			)
				continue;
			const isConst = d.kind === 'const' && !!v.init && isConstant(v.init, this.st.x);
			const r = declare(visibility, v, isConst, this.st.x, this.top);
			lines.push(r.text);
			if (r.assign || r.redim) {
				this.ctx.unsupported(
					v,
					'A module variable cannot have an initial value in VBA; set it in a procedure',
				);
			}
		}
		this.st.line(s, ...lines);
	}

	private enumeration(s: B.Statement, d: B.TSEnumDeclaration, visibility: string): void {
		this.st.lead(s);
		const w = this.ctx.writer;
		w.line(`${visibility} Enum ${vbaIdentifier(d.id.name)}`);
		this.ctx.comments.reached(d.loc?.start.line ?? 0);
		w.nested(() => {
			for (const m of d.members) {
				const name = this.ctx.name(m.id.type === 'Identifier' ? m.id.name : m.id.value, m.id);
				this.st.line(m, m.initializer ? `${name} = ${this.st.x.text(m.initializer)}` : name);
			}
		});
		this.st.close(d.loc?.end.line ?? 0);
		w.line('End Enum');
	}
}
