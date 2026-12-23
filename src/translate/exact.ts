// The `exact` members of a project translated with `exactNumbers`: what JavaScript reads, calls
// and stores when a number has more digits than its own can hold. `M.exact.Total()` is a function
// of module M, `account.exact.Balance` a member of an instance. Each passes to the ordinary member
// and converts what goes in and out, so translated modules keep reading each other as they do.
import type { BoundProcedure, ParamSymbol, StaticType } from 'vba-interpreter/semantic';
import { EXACT_MEMBERS } from '../bridge/names';
import {
	assign,
	call,
	exprStmt,
	id,
	lit,
	member,
	str,
	type ClassMember,
	type Expr,
	type Param,
	type Stmt,
} from '../ts/ast';
import type { ModuleContext } from './context';
import type { ExpressionTranslator } from './expressions';
import type { AccessorForm } from './members';
import { exactShape, exactType, exportedVariant, losesDigits } from './numeric-variant';

/** Collects the exact members of one module, and writes the class that holds them. */
export class ExactSurface {
	private readonly members: ClassMember[] = [];
	private readonly target: string;

	constructor(
		private readonly ctx: ModuleContext,
		private readonly x: ExpressionTranslator,
	) {
		this.target = ctx.generated().name('target');
	}

	private get form() {
		return this.ctx.options.exactNumbers;
	}

	/** The ordinary member the exact one passes to. */
	private place(name: string): Expr {
		return this.ctx.isClass ? member(member(id('this'), this.target), name) : id(name);
	}

	/** The value JavaScript receives, and its type. */
	private out(value: Expr, t: StaticType): { value: Expr; type: string } {
		const type = exactType(t);
		if (type === 'LongLong' && this.form === 'bigint')
			return { value: call(this.x.helper('exactInteger'), [value]), type: 'bigint' };
		if (type)
			return { value: call(this.x.helper('exactText'), [value, str(type)]), type: 'string' };
		if (losesDigits(t))
			return {
				value: call(this.x.helper('exactVariant'), [value]),
				type: this.ctx.imports.type('Variant'),
			};
		const shape = exactShape(t);
		if (shape)
			return {
				value: call(this.x.helper('exactRecord'), [value, shape]),
				type: this.ctx.imports.type('Variant'),
			};
		return { value, type: this.ctx.types.ts(t) };
	}

	/** The type of an array's elements, when they are large numbers. */
	private elements(t: StaticType) {
		return t.kind === 'array' ? exactType(t.element) : undefined;
	}

	/** The type JavaScript may give for a parameter or a store. */
	private input(t: StaticType): string {
		if (exactType(t)) return this.ctx.imports.type('ExactInput');
		if (t.kind !== 'array' || !this.elements(t)) return this.ctx.types.ts(t);
		return this.ctx.imports.type('ExactInput') + '[]'.repeat(Math.max(1, t.rank ?? 1));
	}

	private received(value: Expr, t: StaticType): Expr {
		const type = exactType(t);
		if (type) return call(this.x.helper('fromExact'), [value, str(type)]);
		const element = this.elements(t);
		return element ? call(this.x.helper('exactArray'), [value, str(element)]) : value;
	}

	/** The Public variables and constants of the module. */
	private values(): void {
		const { variables, consts } = this.ctx.module;
		const add = (name: string, t: StaticType, writable: boolean): void => {
			if (!losesDigits(t) && !exactShape(t)) return;
			const read = this.out(this.place(name), t);
			this.members.push({
				kind: 'get',
				name,
				params: [],
				returnType: read.type,
				body: [{ kind: 'return', value: read.value }],
			});
			if (!writable || !losesDigits(t) || t.kind === 'array') return;
			this.members.push({
				kind: 'set',
				name,
				params: [{ name: 'value', type: this.input(t) }],
				body: [exprStmt(assign(this.place(name), this.received(id('value'), t)))],
			});
		};
		for (const v of variables) if (v.isPublic) add(this.ctx.valueName(v.name), v.type, true);
		// A class's constants are not members of its instances.
		if (!this.ctx.isClass)
			for (const c of consts)
				if (c.isPublic && c.type) add(this.ctx.valueName(c.name), c.type, false);
	}

	/** A Public procedure, when a number it takes or gives can lose digits. */
	procedure(bp: BoundProcedure, form: AccessorForm, params: readonly Param[]): void {
		const result =
			bp.kind === 'PropertyGet' || bp.kind === 'Function' ? bp.result?.type : undefined;
		if (
			!this.form ||
			!bp.isPublic ||
			bp.declaration.scope === 'Friend' ||
			!(
				[...bp.params.map((p) => p.type), ...(result ? [result] : [])].some(losesDigits) ||
				(result && exactShape(result))
			)
		)
			return;
		if (form.style === 'accessor') return this.accessor(bp, form.name, result);
		// The value of a Property Let with a ParamArray is the last item of the rest.
		const taken = bp.params.slice(0, params.length);
		const invoked = call(
			this.place(form.name),
			taken.map((p, i) => this.argument(p, params[i]!.name)),
		);
		this.ctx.waits?.calls.set(invoked, bp);
		const called = exportedVariant(bp)
			? call(this.x.helper('variantCall'), [{ kind: 'arrow', params: [], body: invoked }])
			: invoked;
		const out = result ? this.out(called, result) : undefined;
		const body: Stmt[] = [out ? { kind: 'return', value: out.value } : exprStmt(called)];
		this.ctx.waits?.wrappers.add(body);
		this.members.push({
			kind: 'method',
			name: form.name,
			params: taken.map((p, i) => this.param(p, params[i]!)),
			returnType: out?.type ?? 'void',
			body,
		});
	}

	private accessor(bp: BoundProcedure, name: string, result: StaticType | undefined): void {
		if (result) {
			const out = this.out(this.place(name), result);
			this.members.push({
				kind: 'get',
				name,
				params: [],
				returnType: out.type,
				body: [{ kind: 'return', value: out.value }],
			});
			return;
		}
		const t = bp.params[0]!.type;
		this.members.push({
			kind: 'set',
			name,
			params: [{ name: 'value', type: this.input(t) }],
			body: [exprStmt(assign(this.place(name), this.received(id('value'), t)))],
		});
	}

	private isRef(p: ParamSymbol): boolean {
		return this.ctx.facts.refParams.has(p);
	}

	private param(p: ParamSymbol, written: Param): Param {
		if (written.rest) return { name: written.name, type: written.type, rest: true };
		const optional = p.optional || undefined;
		if (this.isRef(p) && losesDigits(p.type)) {
			const cell = exactType(p.type) ? this.ctx.imports.type('Variant') : this.input(p.type);
			return { name: written.name, type: `${this.ctx.imports.type('Ref')}<${cell}>`, optional };
		}
		const known = exactType(p.type) ?? this.elements(p.type);
		const type = known ? this.input(p.type) : (written.type ?? 'any');
		return { name: written.name, type, optional };
	}

	private argument(p: ParamSymbol, name: string): Expr {
		if (p.paramArray) return { kind: 'spread', operand: id(name) };
		if (!this.isRef(p) || !losesDigits(p.type)) return this.received(id(name), p.type);
		const type = exactType(p.type);
		const element = this.elements(p.type);
		const how = type ? [str(type)] : element ? [str(element), lit('true')] : [];
		return call(this.x.helper('exactCell'), [id(name), ...how]);
	}

	/** The members written: a class of them, and what reaches it. */
	write(): { readonly getter: ClassMember[]; readonly after: Stmt[] } {
		if (!this.form) return { getter: [], after: [] };
		const { ctx } = this;
		const use = (...holder: Expr[]): Stmt =>
			exprStmt(
				call(this.x.helper('useExactNumbers'), [
					str(this.form as string),
					...(ctx.isClass ? [id(ctx.module.name)] : []),
					...holder,
				]),
			);
		this.values();
		// A class that others implement would ask them for the same `exact` member.
		const isInterface = ctx.bound.modules.some((m) => m.implements.includes(ctx.module));
		if (!this.members.length || isInterface)
			return { getter: [], after: [{ kind: 'blank' }, use()] };
		const generated = ctx.generated();
		const holder = generated.name(`${ctx.module.name}Exact`);
		const exact = generated.name('exact');
		const mark: ClassMember = {
			kind: 'field',
			name: EXACT_MEMBERS,
			static: true,
			readonly: true,
			init: lit('true'),
		};
		if (!ctx.isClass)
			return {
				getter: [],
				after: [
					{ kind: 'blank' },
					{ kind: 'class', name: holder, members: [mark, ...this.members] },
					{
						kind: 'var',
						keyword: 'const',
						name: exact,
						init: { kind: 'new', callee: id(holder), args: [] },
						exported: true,
					},
					use(id(holder)),
				],
			};
		const target: ClassMember[] = [
			{
				kind: 'field',
				name: this.target,
				type: ctx.module.name,
				access: 'private',
				readonly: true,
			},
			{
				kind: 'constructor',
				name: 'constructor',
				params: [{ name: 'target', type: ctx.module.name }],
				body: [exprStmt(assign(member(id('this'), this.target), id('target')))],
			},
		];
		return {
			getter: [
				{
					kind: 'get',
					name: exact,
					params: [],
					returnType: holder,
					body: [
						{ kind: 'return', value: { kind: 'new', callee: id(holder), args: [id('this')] } },
					],
				},
			],
			after: [
				{ kind: 'blank' },
				{
					kind: 'class',
					name: holder,
					exported: true,
					members: [mark, ...target, ...this.members],
				},
				use(id(holder)),
			],
		};
	}
}
