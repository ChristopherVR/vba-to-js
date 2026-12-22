// One VBA module as one TypeScript module. A standard module's members are top-level
// declarations (Public ones exported); a class module is an exported class whose fields, events,
// accessors and methods are its members, with its constants, enums and types beside it. The
// output keeps the members' order, their comments and the blank lines between them.
import type { ModuleMember, Span } from 'vba-interpreter/lang';
import type { BoundProcedure } from 'vba-interpreter/semantic';
import {
	DEFAULT_GET,
	DEFAULT_LET,
	DEFAULT_SET,
	DISPATCH_PREFIX,
	FRIEND_METADATA,
	INTERFACE_MEMBERS,
	NEW_ENUM,
	PRAGMA,
} from '../bridge/names';
import { call, exprStmt, id, str, type ClassMember, type Stmt } from '../ts/ast';
import { commentStmt } from './body';
import { at, type ModuleContext } from './context';
import { DeclarationTranslator } from './declarations';
import { ExpressionTranslator } from './expressions';
import { pragma } from './jumps';
import { ExactSurface } from './exact';
import { moduleObjects, ownedFields } from './lifetime';
import { declareVariable } from './locals';
import { accessorForm, implementedBy } from './members';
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
	private readonly friendMembers: string[] = [];
	private readonly interfaceMembers = new Set<string>();
	private readonly dispatch = new Map<string, string>();
	private lastLine = 0;

	constructor(private readonly ctx: ModuleContext) {
		this.x = new ExpressionTranslator(ctx, null);
		this.decls = new DeclarationTranslator(ctx, this.x);
		this.exact = new ExactSurface(ctx, this.x);
	}

	/** The module's statements, without its imports (they are known only once it is written). */
	translate(): Stmt[] {
		const module = this.ctx.module;
		const ast = module.ast;
		if (ast.header) this.push(pragmaLines(this.x.sourceText(ast.header)), ast.header.span, true);
		for (const m of ast.members) this.member(m);
		const rest = this.ctx.comments.rest().map(commentStmt);
		const exact = this.exact.write();
		if (!this.ctx.isClass)
			return [...this.top, ...moduleObjects(this.ctx, this.x), ...exact.after, ...rest];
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
					...exact.getter,
					...this.dispatchMembers(),
					...(this.friendMembers.length > 0
						? [
								{
									kind: 'field',
									name: FRIEND_METADATA,
									static: true,
									readonly: true,
									init: { kind: 'array', items: this.friendMembers.map(str) },
								} as const,
							]
						: []),
					...(rest as ClassMember[]),
				],
			},
			...exact.after,
		];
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

	/** Keep the declared member names available through a Variant or Object reference. */
	private dispatchMembers(): ClassMember[] {
		const { defaultMember, newEnum } = this.ctx.module;
		const fields: ClassMember[] = [];
		for (const [key, value] of this.dispatch) {
			fields.push({
				kind: 'field',
				name: DISPATCH_PREFIX + key,
				static: true,
				readonly: true,
				init: str(value),
			});
		}
		for (const v of this.ctx.module.variables)
			if (!v.isPublic && this.ctx.facts.late.reaches(v.name))
				this.interfaceMembers.add(this.ctx.valueName(v.name).toLowerCase());
		if (this.interfaceMembers.size) {
			fields.push({
				kind: 'field',
				name: INTERFACE_MEMBERS,
				static: true,
				readonly: true,
				init: str([...this.interfaceMembers].join(',')),
			});
		}
		for (const [name, group, access] of [
			[DEFAULT_GET, defaultMember, 'get'],
			[DEFAULT_LET, defaultMember, 'let'],
			[DEFAULT_SET, defaultMember, 'set'],
			[NEW_ENUM, newEnum, 'get'],
		] as const) {
			const proc = group?.forAccess(access);
			if (!group || !proc) continue;
			const form = accessorForm(group, proc, (n) => this.ctx.valueName(n), this.ctx.generated());
			fields.push({ kind: 'field', name, static: true, readonly: true, init: str(form.name) });
		}
		return fields;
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
		const last = list.at(-1);
		if (trailing && last && last.kind !== 'blank')
			list[list.length - 1] = { ...last, trailing: trailing.text } as Item;
		else if (trailing) list.push(commentStmt(trailing));
		into.push(...list);
		this.lastLine = span.end.line;
	}

	private member(m: ModuleMember): void {
		const isClass = this.ctx.isClass;
		switch (m.kind) {
			case 'OptionExplicit':
			case 'OptionBase':
			case 'OptionCompare':
			case 'OptionPrivateModule':
			case 'AttributeStatement':
			case 'DefTypeStatement':
			case 'ImplementsStatement':
				return this.push([pragma(this.x.sourceText(m).trim(), m)], m.span, true);
			case 'ConstDeclaration':
				return this.push(() => this.decls.constants(m, !isClass), m.span, true);
			case 'EnumDeclaration':
				return this.push(() => [this.decls.enumeration(m, !isClass)], m.span, true);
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
		if (!bp.isPublic && (iface || this.ctx.facts.late.reaches(bp.name)))
			this.interfaceMembers.add(form.name.toLowerCase());
		if (!this.ctx.isClass) {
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
				},
			];
		}
		const access = isPublic ? undefined : ('private' as const);
		const name = bp.name.toLowerCase();
		if (!this.ctx.isForm && name === 'class_initialize' && bp.params.length === 0) {
			return [
				...statics,
				{ kind: 'constructor', name: 'constructor', params: [], body: t.body, at: where },
			];
		}
		const kind = form.style === 'accessor' ? (bp.kind === 'PropertyGet' ? 'get' : 'set') : 'method';
		if (
			group &&
			this.ctx.generated().qualified.has(group) &&
			bp.isPublic &&
			(kind !== 'method' || group.method)
		) {
			// The interface class can itself be instantiated and accessed through Object.
			this.dispatch.set(`${kind === 'set' ? 'alias' : 'get'}:${name}`, form.name);
		}
		if (kind === 'method' && bp.isPublic && bp.declaration.scope !== 'Friend') {
			// JavaScript method names alone don't describe indexed properties or Ref cells.
			if (bp.kind.startsWith('Property')) {
				const access = bp.kind.slice('Property'.length).toLowerCase();
				this.dispatch.set(`${access}:${name}`, form.name);
			}
			if (this.ctx.facts.late.members.has(bp)) {
				const names = bp.params.map((p) => p.name + (p.paramArray ? '*' : p.optional ? '?' : ''));
				this.dispatch.set(`params:${form.name.toLowerCase()}`, names.join(','));
			}
			if (bp.kind.startsWith('Property') || this.ctx.facts.late.members.has(bp)) {
				const types = bp.params.map((p) => (p.type.kind === 'scalar' ? p.type.vt : ''));
				if (types.some(Boolean))
					this.dispatch.set(`types:${form.name.toLowerCase()}`, types.join(','));
			}
			this.writableParameters(bp, form.name);
		} else if (this.ctx.isForm && bp.kind === 'Sub' && bp.name.includes('_')) {
			// The host object calls the module's event handlers, public or not.
			this.writableParameters(bp, form.name);
		}
		if (bp.declaration.scope === 'Friend') this.friendMembers.push(`${kind}:${form.name}`);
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
			},
		];
	}

	/** Which parameters take a cell, for a call that finds the method at run time. */
	private writableParameters(bp: BoundProcedure, name: string): void {
		const refs = bp.params.flatMap((p, i) =>
			this.ctx.facts.refParams.has(p)
				? [String(i)]
				: this.ctx.facts.writtenRests.has(p)
					? ['*']
					: [],
		);
		if (refs.length) this.dispatch.set(`ref:${name.toLowerCase()}`, refs.join(','));
	}
}

/** Header lines (`VERSION 1.0 CLASS`, `BEGIN ... END`) as pragma comments. */
function pragmaLines(text: string): Stmt[] {
	return text
		.split(/\r?\n/)
		.filter((l) => l.trim() !== '')
		.map((l) => ({ kind: 'comment', text: ` ${PRAGMA} ${l.trimEnd()}` }));
}
