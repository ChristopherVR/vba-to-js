// One VBA module as one TypeScript module. A standard module's members are top-level
// declarations (Public ones exported); a class module is an exported class whose fields, events,
// accessors and methods are its members, with its constants, enums and types beside it. The
// output keeps the members' order, their comments and the blank lines between them.
import type { ModuleMember, Span } from 'vba-interpreter/lang';
import type { BoundProcedure } from 'vba-interpreter/semantic';
import { PRAGMA } from '../bridge/names';
import { call, exprStmt, id, str, type ClassMember, type Stmt } from '../ts/ast';
import { commentStmt, commentText } from './comments';
import { ClassMetadata } from './class-metadata';
import { at, type ModuleContext } from './context';
import { DeclarationTranslator } from './declarations';
import { ExpressionTranslator } from './expressions';
import { pragma } from './jumps';
import { isHandler } from './event-facts';
import { ExactSurface } from './exact';
import { moduleObjects, ownedFields } from './lifetime';
import { declareVariable } from './locals';
import { accessorForm, implementedBy, lateName } from './members';
import { ProcedureTranslator } from './procedure';

type Item = Stmt | ClassMember;

export class ModuleTranslator {
	private readonly x: ExpressionTranslator;
	private readonly decls: DeclarationTranslator;
	private readonly exact: ExactSurface;
	/** Top-level statements (everything in a standard module; types and constants of a class). */
	private readonly top: Stmt[] = [];
	/** Class members, for a class module. */
	private readonly members: ClassMember[] = [];
	private readonly metadata: ClassMetadata;
	/** The names of the Private handlers of a document module (`Worksheet_Change`). */
	private readonly handlers: string[] = [];
	private lastLine = 0;

	constructor(private readonly ctx: ModuleContext) {
		this.x = new ExpressionTranslator(ctx, null);
		this.decls = new DeclarationTranslator(ctx, this.x);
		this.exact = new ExactSurface(ctx, this.x);
		this.metadata = new ClassMetadata(ctx, this.x);
	}

	/** The module's statements, without its imports (they are known only once it is written). */
	translate(): Stmt[] {
		const module = this.ctx.module;
		const ast = module.ast;
		if (ast.header) this.push(pragmaLines(this.x.sourceText(ast.header)), ast.header.span, true);
		if (this.ctx.isClass) this.settleSplit();
		for (const m of ast.members) this.member(m);
		const rest = this.ctx.comments.rest().map(commentStmt);
		const exact = this.exact.write();
		if (!this.ctx.isClass)
			return [
				...this.top,
				...moduleObjects(this.ctx, this.x),
				...exact.after,
				...rest,
				...this.exportedHandlers(),
			];
		const implemented = module.implements.map((i) => {
			if (this.ctx.isOther(i.name)) this.ctx.imports.fromModule(i.name, i.name);
			return i.name;
		});
		return [
			...this.top,
			...(this.top.length > 0 ? [{ kind: 'blank' } as Stmt] : []),
			{
				kind: 'class',
				name: module.name,
				exported: true,
				extends: this.ctx.isForm ? this.formBase() : undefined,
				implements: implemented.length > 0 ? implemented : undefined,
				members: [
					...this.formConstructor(),
					...this.members,
					...ownedFields(this.ctx, this.x, this.members),
					...this.metadata.watchedFields(),
					...exact.getter,
					...this.metadata.members(),
					...(rest as ClassMember[]),
				],
			},
			...exact.after,
		];
	}

	/** The handlers the application calls in the module of a document, which VBA has as Private. */
	private exportedHandlers(): Stmt[] {
		if (this.handlers.length === 0) return [];
		return [{ kind: 'blank' }, { kind: 'exportList', names: this.handlers }];
	}

	private formBase(): string {
		const base = this.x.helper('VbForm');
		return base.kind === 'id' ? base.name : 'VbForm';
	}

	/**
	 * A form's variables are declared, then UserForm_Initialize runs: here, or in an asynchronous
	 * translation where the form is made (`vbNew(Dialog, LoadAsync)`), as a constructor cannot wait.
	 */
	private formConstructor(): ClassMember[] {
		if (!this.ctx.isForm) return [];
		const load = this.ctx.options.async
			? []
			: [exprStmt(call(this.x.helper('Load'), [id('this')]))];
		const base = call(id('super'), [str(this.ctx.module.name)]);
		return [
			{
				kind: 'constructor',
				name: 'constructor',
				params: [],
				body: [exprStmt(base), ...load],
			},
			{ kind: 'blank' },
		];
	}

	/** Adds items with the comments before them; `topLevel` items stay outside a class. */
	private push(
		make: readonly Item[] | (() => readonly Item[]),
		span: Span,
		topLevel: boolean,
	): void {
		const into = (topLevel || !this.ctx.isClass ? this.top : this.members) as Item[];
		const leading = this.ctx.comments.before(span.start.offset);
		const items = typeof make === 'function' ? make() : make;
		const firstLine = leading[0]?.span.start.line ?? span.start.line;
		if (into.length > 0 && this.ctx.comments.blankBetween(this.lastLine, firstLine))
			into.push({ kind: 'blank' });
		let line = firstLine;
		for (const c of leading) {
			if (
				this.ctx.comments.blankBetween(line, c.span.start.line) &&
				into.length > 0 &&
				c !== leading[0]
			) {
				into.push({ kind: 'blank' });
			}
			into.push(commentStmt(c));
			line = c.span.end.line;
		}
		if (leading.length > 0 && this.ctx.comments.blankBetween(line, span.start.line))
			into.push({ kind: 'blank' });
		const trailing = this.ctx.comments.trailingOn(span.end.line);
		const list = [...items];
		if (trailing) {
			// A setter, a factory or accessors come after the declaration the comment is about.
			const made = (i: Item): boolean => ['function', 'get', 'set'].includes(i.kind);
			const isProcedure = list.some((i) => made(i) && 'at' in i && i.at?.line === span.start.line);
			let own = list.length - 1;
			while (!isProcedure && own > 0 && made(list[own] as Item)) own--;
			const item = list[own];
			if (item && item.kind !== 'blank' && item.kind !== 'comment')
				list[own] = { ...item, trailing: commentText(trailing) } as Item;
			else list.push(commentStmt(trailing));
		}
		into.push(...list);
		this.lastLine = span.end.line;
		const next = this.ctx.module.ast.members.find((m) => m.span.start.offset > span.start.offset);
		for (const c of this.ctx.comments.closing(next?.span.start.offset ?? Number.POSITIVE_INFINITY)) {
			into.push(commentStmt(c));
			this.lastLine = c.span.end.line;
		}
	}

	/** A `#If` block with members of the class and declarations beside it is not one place here. */
	private settleSplit(): void {
		const members = new Set(['VariableDeclaration', 'EventDeclaration', 'ProcedureDeclaration']);
		for (const { from, to } of this.ctx.comments.outermost) {
			const held = this.ctx.module.ast.members
				.filter((m) => m.span.start.offset > from && m.span.end.offset < to)
				.map((m) => members.has(m.kind));
			if (held.includes(true) && held.includes(false)) this.ctx.comments.settle(from + 1, -1);
		}
	}

	private member(m: ModuleMember): void {
		const isClass = this.ctx.isClass;
		switch (m.kind) {
			case 'OptionExplicit':
			case 'OptionBase':
			case 'OptionCompare':
			case 'OptionPrivateModule':
			case 'DefTypeStatement':
			case 'ImplementsStatement':
				return this.push([pragma(this.x.sourceText(m).trim(), m)], m.span, true);
			case 'AttributeStatement': {
				// `Attribute App.VB_VarHelpID = -1` stays after the variable it is about.
				const [variable, attribute] = m.name.toLowerCase().split('.');
				const ofField =
					attribute !== undefined &&
					this.ctx.module.variables.some((v) => v.name.toLowerCase() === variable);
				return this.push([pragma(this.x.sourceText(m).trim(), m)], m.span, !ofField);
			}
			case 'ConstDeclaration':
				return this.push(() => this.decls.constants(m, !isClass), m.span, true);
			case 'EnumDeclaration':
				return this.push(() => [this.decls.enumeration(m, true)], m.span, true);
			case 'TypeDeclaration':
				return this.push(() => this.decls.record(m, !isClass), m.span, true);
			case 'DeclareStatement':
				return this.push(this.decls.declare(m), m.span, true);
			case 'EventDeclaration':
				return this.push([this.decls.event(m)], m.span, false);
			case 'VariableDeclaration': {
				const { stmts, fields } = this.decls.variables(m);
				return this.push(isClass ? fields : stmts, m.span, false);
			}
			case 'ProcedureDeclaration': {
				const proc = this.ctx.module.procedures.find((p) => p.declaration === m);
				if (proc) this.push(() => this.procedure(proc), m.span, false);
				return;
			}
		}
	}

	/** A procedure as a function (standard module) or a member (class), with its Static locals. */
	private procedure(bp: BoundProcedure): Item[] {
		const t = new ProcedureTranslator(this.ctx, bp).translate();
		this.ctx.waits?.bodies.set(t.body, bp);
		const group = this.ctx.module.groups.get(bp.name.toLowerCase());
		const form = group
			? accessorForm(group, bp, (n) => this.ctx.valueName(n), this.ctx.generated(bp.module.name))
			: { style: 'method' as const, name: bp.name };
		this.exact.procedure(bp, form, t.params);
		const where = at(bp.declaration.span);
		const statics: Item[] = t.statics.map(({ symbol, name }) => {
			const d = declareVariable(this.x, symbol, name);
			if (!this.ctx.isClass || d.kind !== 'var') return d;
			return {
				kind: 'field',
				name,
				type: d.type,
				init: d.init,
				access: 'private',
				readonly: d.keyword === 'const',
				at: d.at,
			} as ClassMember;
		});
		const iface = implementedBy(bp.module, bp.name);
		const isPublic = bp.isPublic || iface !== undefined;
		const hidden = iface ? lateName(this.ctx.bound, bp) === undefined : this.ctx.facts.late.reaches(bp.name);
		if (!bp.isPublic && hidden)
			this.metadata.interfaceMembers.add(form.name.toLowerCase());
		if (!this.ctx.isClass) {
			if (bp.module.kind === 'document' && isHandler(bp)) this.handlers.push(form.name);
			return [
				...statics,
				{
					kind: 'function',
					name: form.name,
					params: t.params,
					returnType: t.returnType,
					body: t.body,
					exported: bp.isPublic,
					at: where,
					heading: t.heading,
				},
			];
		}
		const access = isPublic ? undefined : ('private' as const);
		const name = bp.name.toLowerCase();
		if (!this.ctx.isForm && name === 'class_initialize' && bp.params.length === 0) {
			return [
				...statics,
				{
					kind: 'constructor',
					name: 'constructor',
					params: [],
					body: t.body,
					at: where,
					heading: t.heading,
				},
			];
		}
		const kind = form.style === 'accessor' ? (bp.kind === 'PropertyGet' ? 'get' : 'set') : 'method';
		this.metadata.member(bp, group, form.name, kind);
		if (bp.declaration.scope === 'Friend') this.metadata.friendMembers.push(`${kind}:${form.name}`);
		return [
			...statics,
			{
				kind,
				name: form.name,
				params: t.params,
				returnType: kind === 'set' ? undefined : t.returnType,
				body: t.body,
				access,
				at: where,
				heading: t.heading,
			},
		];
	}
}

/** Header lines (`VERSION 1.0 CLASS`, `BEGIN ... END`) as pragma comments. */
function pragmaLines(text: string): Stmt[] {
	return text
		.split(/\r?\n/)
		.filter((l) => l.trim() !== '')
		.map((l) => ({ kind: 'comment', text: ` ${PRAGMA} ${l.trimEnd()}` }));
}
