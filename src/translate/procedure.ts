// One Sub, Function or Property as a TypeScript function or class member: typed parameters
// (`Ref<T>` for a ByRef parameter the procedure writes, a default for an Optional one, a rest
// parameter for a ParamArray), the body laid out by its shape, and the result returned directly
// or through a `result` variable. Static locals are hoisted next to the function by the module.
import type { Expression, Statement } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type ParamSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { PRAGMA, setterKind, SETTER_KIND, SHADOW_LOCAL, STATIC_PROCEDURE } from '../bridge/names';
import {
	assign,
	call,
	exprStmt,
	id,
	member,
	str,
	type Expr,
	type Param,
	type Stmt,
} from '../ts/ast';
import type { Block, SourceComment } from '../front/comments';
import { BodyTranslator } from './body';
import { commentStmt, commentText } from './comments';
import { at, ProcedureContext, type ModuleContext } from './context';
import { alwaysReturns, returnsSomewhere, DirectReturns } from './direct';
import { ExpressionTranslator } from './expressions';
import { JumpTranslator } from './jumps';
import { heldOperands, madeReceivers } from './held';
import { answersOutside, isPassedByValue } from './event-facts';
import { countObjects, holdsObject, objectSlots } from './lifetime';
import { declareVariable, initialValue, slotType } from './locals';
import { accessorForm } from './members';
import { NULL_TEXT, nullableStore } from './null-text';
import { exportedVariant } from './numeric-variant';
import { shapeOf } from './shape';

/** A translated procedure, before the module decides whether it is a function or a member. */
export interface TranslatedProcedure {
	readonly params: readonly Param[];
	readonly returnType: string | undefined;
	readonly body: readonly Stmt[];
	/** The comment on the procedure's first line. */
	readonly heading: string | undefined;
	/** Static locals, declared by the module next to the function (or as fields). */
	readonly statics: readonly { readonly symbol: VariableSymbol; readonly name: string }[];
}

/** A `#If` block that goes with the declarations in it. */
interface MovedBlock extends Block {
	readonly lines: SourceComment[];
	readonly last: VariableSymbol;
}

export class ProcedureTranslator {
	private readonly proc: ProcedureContext;
	private readonly x: ExpressionTranslator;
	private readonly body: BodyTranslator;

	constructor(
		private readonly ctx: ModuleContext,
		private readonly bp: BoundProcedure,
	) {
		this.proc = new ProcedureContext(ctx, bp);
		this.x = new ExpressionTranslator(ctx, this.proc);
		this.body = new BodyTranslator(this.x, this.proc);
	}

	translate(): TranslatedProcedure {
		const bp = this.bp;
		const decl = bp.declaration;
		const shape = shapeOf(bp, this.ctx.bound, this.ctx.leaves);
		this.proc.jumps = new JumpTranslator(this.body, shape);
		this.proc.direct =
			shape.kind === 'plain' && !this.ctx.facts.counting.has(bp)
				? DirectReturns.for(this.ctx.bound, bp, this.ctx.comments)
				: null;
		const returns = bp.kind === 'Function' || bp.kind === 'PropertyGet';
		const resultType = bp.result?.type ?? bp.returnType;
		if (returns && !this.proc.direct) {
			this.proc.resultName = this.proc.fresh('result');
			this.proc.returnValue = () => {
				const value = id(this.proc.resultName as string);
				return exportedVariant(bp) ? call(this.x.helper('variantResult'), [value]) : value;
			};
		} else if (returns) {
			// Request the initializer's helper imports only on a real fallthrough
			// or Exit Function. A direct object return never mentions Nothing.
			this.proc.returnValue = () => (bp.result ? initialValue(this.x, bp.result) : undefined);
		}
		if (shape.kind !== 'plain') for (const l of bp.locals) this.proc.hoisted.add(l);
		this.proc.objectSlots = objectSlots(this.proc);
		if (this.proc.objectSlots) {
			this.proc.operands = heldOperands(this.x, bp);
			this.proc.receivers = madeReceivers(this.x, bp);
		}
		this.hoistNested(decl.body);
		this.proc.hoistConstants =
			bp.consts.length > 0 &&
			(shape.kind === 'machine' ||
				bp.locals.some((local) => {
					const width = local.declaration?.asClause?.fixedLength;
					if (!width) return false;
					const b = this.ctx.bound.binding(width);
					return b?.kind === 'const' && b.symbol.procedure !== null;
				}));
		// JavaScript has no parameter after a rest one: the value of a Property Let or Set that takes
		// a ParamArray is the last item of the rest.
		const rest = bp.params.find((p) => p.paramArray);
		const after = rest && bp.params.at(-1) !== rest ? bp.params.at(-1) : undefined;
		const params = bp.params.filter((p) => p !== after).map((p) => this.param(p));
		const places = bp.params
			.filter((p) => this.ctx.facts.addresses.own.has(p))
			.map((p) => this.ownPlace(p));
		const resultPlace =
			this.proc.resultName && bp.result && this.ctx.facts.addresses.own.has(bp.result)
				? [this.ownPlace(bp.result, this.proc.resultName)]
				: [];
		const endOffset = decl.endSpan?.start.offset ?? decl.span.end.offset;
		const groups = this.movedBlocks(decl);
		this.settleMoved(decl);
		const heading = this.body.heading(decl.body, endOffset);
		// `#Else`, another first line and `#End If` come before all that this one declares.
		const header = this.ctx.comments
			.closing(decl.body[0]?.span.start.offset ?? endOffset)
			.map(commentStmt);
		const main = this.proc.jumps.layout(decl.body, endOffset);
		const attributes = decl.attributes.map((a): Stmt => ({
			kind: 'comment',
			text: ` ${PRAGMA} ${this.x.sourceText(a).trim()}`,
			at: at(a.span),
		}));
		const out: Stmt[] = [...header, ...attributes];
		if (rest && after) {
			const last = call(member(id(this.proc.localName(rest)), 'pop'), []);
			out.push({ ...this.param(after), kind: 'var', keyword: 'let', init: last });
		}
		for (const p of bp.params) {
			if (p.optional && p.type.kind === 'variant' && !this.ctx.facts.refParams.has(p)) {
				const target = id(this.proc.localName(p));
				out.push(exprStmt(assign(target, call(this.x.helper('unwrapOptionalValue'), [target]))));
			}
		}
		out.push(...places);
		if (rest && this.ctx.facts.arrayRests.has(rest)) {
			const target = id(this.proc.localName(rest));
			out.push(exprStmt(assign(target, call(this.x.helper('paramArray'), [target]))));
		}
		if (this.proc.hoistConstants)
			forEachStatement(decl.body, (s) => {
				if (s.kind === 'ConstDeclaration') out.push(...this.body.misc.constants(s));
			});
		if (this.proc.resultName && bp.result) {
			out.push(declareVariable(this.x, bp.result, this.proc.resultName), ...resultPlace);
		}
		for (const l of bp.locals) {
			// An undeclared name the code only reads from the host object needs no variable.
			const unused = l.implicit && !this.proc.referenced.has(l) && !this.ctx.facts.cells.has(l);
			if (!this.proc.hoisted.has(l) || unused) continue;
			const where = l.declaration?.span.start.offset;
			const group = groups.find((g) => where !== undefined && g.from < where && where < g.to);
			// The lines of `#If ... Dim ... #Else ... #End If` go around the declaration.
			while (group?.lines[0] && group.lines[0].span.start.offset < (where ?? 0))
				out.push(commentStmt(group.lines.shift() as SourceComment));
			out.push(declareVariable(this.x, l, this.proc.localName(l)));
			if (group && l === group.last) out.push(...group.lines.splice(0).map(commentStmt));
		}
		const start = out.length;
		out.push(...main);
		if (this.proc.resultName) out.push({ kind: 'return', value: this.proc.returnValue() });
		else if (this.proc.direct && !alwaysReturns(out)) {
			const value = this.proc.returnValue();
			if (value) out.push({ kind: 'return', value });
			// TypeScript wants a `get` accessor to return something: a Variant is Empty.
			else if (this.isGetter() && !returnsSomewhere(out))
				out.push({ kind: 'return', value: id('undefined') });
		}
		dropTrailingReturn(out);
		out.push(...this.proc.trailer);
		if (this.proc.objectSlots) {
			const block = out.splice(start);
			out.push(...countObjects(this.x, this.proc, objectSlots(this.proc, true) ?? [], block));
		}
		const aliases = Array.from(this.proc.localNames, ([symbol, alias]) =>
			exprStmt(str(`${SHADOW_LOCAL}${alias}:${this.ctx.valueName(symbol.name)}`)),
		);
		if (decl.isStatic) aliases.unshift(exprStmt(str(STATIC_PROCEDURE)));
		const setter = bp.kind === 'PropertySet' ? 'set' : 'let';
		if (this.isAccessor() && setterKind(bp.params.at(-1)?.type.kind === 'object') !== setter)
			aliases.unshift(exprStmt(str(SETTER_KIND + setter)));
		return {
			params,
			returnType:
				returns && resultType
					? slotType(
							this.x,
							bp.result,
							this.ctx.types.declaration(
								bp.result ? this.ctx.facts.ranks.typed(bp.result) : resultType,
								decl,
							),
						)
					: undefined,
			body: aliases.length ? [...aliases, ...out] : out,
			heading: heading && commentText(heading),
			statics: bp.statics.map((s) => ({ symbol: s, name: this.x.staticName(s) })),
		};
	}

	/**
	 * The `#If` blocks of nothing but `Dim`s that move to the top, with their lines: they move too.
	 */
	private movedBlocks(decl: BoundProcedure['declaration']): MovedBlock[] {
		const { comments } = this.ctx;
		return comments.outermost.flatMap((b): MovedBlock[] => {
			if (b.from < decl.span.start.offset || b.to > decl.span.end.offset) return [];
			const inside = (s: Statement): boolean =>
				b.from < s.span.start.offset && s.span.end.offset < b.to;
			let only = true;
			forEachStatement(decl.body, (s) => {
				if (inside(s) && (s.kind !== 'VariableDeclaration' || s.keyword !== 'Dim')) only = false;
			});
			const locals = this.bp.locals.filter(
				(l) =>
					l.declaration &&
					b.from < l.declaration.span.start.offset &&
					l.declaration.span.end.offset < b.to,
			);
			const last = locals.at(-1);
			if (!only || !last || !locals.every((l) => this.proc.hoisted.has(l))) return [];
			return [{ ...b, last, lines: comments.take(b) }];
		});
	}

	/** A declaration that moves leaves the `#If` block it is in, which then says nothing about it. */
	private settleMoved(decl: BoundProcedure['declaration']): void {
		forEachStatement(decl.body, (s) => {
			const moves =
				s.kind === 'ConstDeclaration'
					? this.proc.hoistConstants
					: s.kind === 'VariableDeclaration' &&
						(s.keyword === 'Static' ||
							decl.isStatic ||
							this.bp.locals.some(
								(l) => this.proc.hoisted.has(l) && s.declarators.some((d) => d === l.declaration),
							));
			if (moves) this.ctx.comments.settle(s.span.start.offset, decl.span.start.offset);
		});
	}

	/** Whether the procedure is written as `get X()`. */
	private isGetter(): boolean {
		return this.bp.kind === 'PropertyGet' && this.inAccessorStyle();
	}

	/** Whether the procedure is written as `set X(value)`. */
	private isAccessor(): boolean {
		const { kind } = this.bp;
		return (kind === 'PropertyLet' || kind === 'PropertySet') && this.inAccessorStyle();
	}

	private inAccessorStyle(): boolean {
		const { bp, ctx } = this;
		const group = ctx.module.groups.get(bp.name.toLowerCase());
		const names = ctx.generated();
		return !!group && accessorForm(group, bp, (n) => n, names).style === 'accessor';
	}

	/** Locals declared inside a block (or not at all) are declared at the top of the function. */
	private hoistNested(body: readonly Statement[]): void {
		const top = new Set<unknown>();
		for (const s of body)
			if (s.kind === 'VariableDeclaration') for (const d of s.declarators) top.add(d);
		for (const l of this.bp.locals)
			if (!l.declaration || !top.has(l.declaration)) this.proc.hoisted.add(l);
	}

	private param(p: ParamSymbol): Param {
		const name = this.proc.localName(p);
		if (p.paramArray) return { name, type: `${this.ctx.imports.type('Variant')}[]`, rest: true };
		const nullable = this.ctx.facts.nullText.has(p);
		const declared = slotType(
			this.x,
			p,
			this.ctx.types.declaration(this.ctx.facts.ranks.typed(p), p.declaration),
		);
		const written = this.ctx.facts.refParams.has(p);
		const base =
			!written && p.passing === 'ByRef' && isPassedByValue(p.type) && answersOutside(this.bp)
				? `${this.ctx.imports.type('ByRef')}<${declared}>`
				: declared;
		if (written) {
			const type = `${this.ctx.imports.type('Ref')}<${base}>`;
			if (!p.optional) return { name, type };
			// An omitted Optional ByRef parameter has its own cell.
			const value = p.defaultValue
				? this.defaultValue(p, p.defaultValue)
				: p.type.kind === 'variant'
					? this.x.helper('Missing')
					: ((nullable ? NULL_TEXT : this.ctx.types.initial(this.x, p.type, null, false)) ??
						id('undefined'));
			const objects = this.ctx.facts.counting.has(this.bp) && holdsObject(p.type);
			const cell: Expr = {
				kind: 'call',
				callee: this.x.helper(objects ? 'objectRef' : 'ref'),
				args: [value],
				typeArgs: [base],
			};
			return {
				name,
				type,
				init: objects ? this.x.calls.args.refs.held(cell, true, p.type.kind === 'variant') : cell,
			};
		}
		if (!p.optional) return { name, type: base };
		if (p.defaultValue) return { name, type: base, init: this.defaultValue(p, p.defaultValue) };
		if (p.type.kind === 'variant') return { name, type: base, init: this.x.helper('Missing') };
		const init = nullable ? NULL_TEXT : this.ctx.types.initial(this.x, p.type, null, false);
		return init ? { name, type: base, init } : { name, type: base, optional: true };
	}

	private defaultValue(p: ParamSymbol, value: Expression): Expr {
		return nullableStore(this.x, p, value) ?? this.x.coerced(value, p.type);
	}

	/**
	 * `const xPlace = refTo(() => x, ...)`: what VarPtr of a ByVal parameter, or of the result, is
	 * the address of.
	 */
	private ownPlace(p: ParamSymbol | VariableSymbol, local = this.proc.localName(p)): Stmt {
		const name = this.proc.fresh(`${local}Place`);
		const init = this.x.calls.args.refs.accessorRef(id(local));
		this.proc.places.set(p, name);
		return { kind: 'var', keyword: 'const', name, init };
	}
}

/** A bare `return;` closing a function body says nothing. */
function dropTrailingReturn(out: Stmt[]): void {
	const last = out.at(-1);
	if (last?.kind === 'return' && last.value === undefined && !last.trailing) out.pop();
}
