// Which places of a project can hold the null string: those whose StrPtr it takes, and all they get
// their text from (see `null-text.ts` for how they are written).
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type BoundModule,
	type BoundProgram,
	type ParamSymbol,
	type StaticType,
	type UdtFieldSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import type { LateCalls } from './late-calls';
import { implementedBy } from './members';

/** A place of the project that can hold the null string. */
export type TextSlot = VariableSymbol | ParamSymbol | UdtFieldSymbol;

export const isString = (t: StaticType | undefined): boolean =>
	t?.kind === 'scalar' && t.name === 'String' && t.enumName === null && !t.fixedLength;

/** Whether a Variant is among what the storage holds. */
export const mayBeVariant = (t: StaticType): boolean =>
	t.kind === 'array' ? mayBeVariant(t.element) : t.kind === 'variant';

/** Whether storage of the type can hold text: a String, a Variant or an array of either. */
const holdsText = (t: StaticType): boolean =>
	t.kind === 'array' ? holdsText(t.element) : t.kind === 'variant' || isString(t);

export class NullText {
	private readonly slots = new Set<TextSlot>();
	/** `[to, from]`: `to` receives the text of `from`. */
	private readonly flows: [TextSlot, TextSlot][] = [];
	private readonly owners = new Map<ParamSymbol, BoundProcedure>();
	private readonly results = new Map<VariableSymbol, BoundProcedure>();
	/** Classes other ones implement, whose members are found at run time. */
	private readonly interfaces = new Set<BoundModule>();

	constructor(
		private readonly bound: BoundProgram,
		taken: readonly Expression[],
		excluded: ReadonlySet<TextSlot>,
		private readonly late: LateCalls,
	) {
		if (taken.length === 0) return;
		for (const module of bound.modules)
			for (const iface of module.implements) this.interfaces.add(iface);
		for (const proc of bound.procedures()) {
			for (const p of proc.params) this.owners.set(p, proc);
			if (proc.result) this.results.set(proc.result, proc);
		}
		for (const proc of bound.procedures()) this.scan(proc);
		const add = (slot: TextSlot | undefined): boolean => {
			if (!slot || this.slots.has(slot) || excluded.has(slot) || !this.eligible(slot)) return false;
			this.slots.add(slot);
			if (mayBeVariant(slot.type)) this.inVariants = true;
			return true;
		};
		for (const e of taken) add(this.slotOf(e));
		for (let changed = true; changed;) {
			changed = false;
			for (const [to, from] of this.flows) if (this.slots.has(to) && add(from)) changed = true;
		}
	}

	/** Whether a place can hold the null string, in whatever form. */
	keeps(slot: TextSlot): boolean {
		return this.slots.has(slot);
	}

	/** Whether the type of the place is `NullableString`. */
	has(slot: TextSlot | null | undefined): boolean {
		return !!slot && isString(slot.type) && this.slots.has(slot);
	}

	/** Whether an expression reads a place whose type is `NullableString`. */
	reads(e: Expression): boolean {
		return this.slots.size > 0 && this.has(this.slotOf(e));
	}

	/** Whether an expression reads an array element or a Variant that can hold the null string. */
	holds(e: Expression): boolean {
		if (this.slots.size === 0 || this.bound.typeOf(e).kind === 'array') return false;
		const slot = this.slotOf(e);
		return !!slot && !isString(slot.type) && this.slots.has(slot);
	}

	/** Whether a Variant of the project can hold the null string. */
	inVariants = false;

	/** The place an assignment stores into, if it can hold the null string. */
	stored(target: Expression): TextSlot | undefined {
		const slot = this.slots.size > 0 ? this.targetOf(target) : undefined;
		return slot && this.slots.has(slot) ? slot : undefined;
	}

	/** The variable an assignment stores into, or the value parameter of a Property Let. */
	private targetOf(e: Expression): TextSlot | undefined {
		if (e.kind === 'CallOrIndex') {
			const inv = this.bound.invocation(e);
			return inv?.kind === 'call'
				? inv.group.forAccess('let')?.params.at(-1)
				: this.elementsOf(e.target);
		}
		if (e.kind === 'Name' || e.kind === 'MemberAccess') {
			const b = this.bound.binding(e);
			if (b?.kind === 'procedure') return b.group.forAccess('let')?.params.at(-1);
		}
		return this.slotOf(e);
	}

	/** The variable, parameter or function result an expression names, if it is one. */
	private slotOf(e: Expression): TextSlot | undefined {
		if (e.kind === 'Paren') return this.slotOf(e.expression);
		if (e.kind === 'CallOrIndex') {
			const inv = this.bound.invocation(e);
			if (inv?.kind !== 'call') return this.elementsOf(e.target);
			return inv.indexResult ? undefined : (inv.group.forAccess('get')?.result ?? undefined);
		}
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return undefined;
		const b = this.bound.binding(e);
		switch (b?.kind) {
			case 'variable':
			case 'implicit':
			case 'param':
				return b.symbol;
			case 'udtField':
				return b.field;
			case 'member':
				return e.kind === 'MemberAccess' ? this.fieldOf(e) : undefined;
			case 'result':
				return b.procedure.result ?? undefined;
			case 'procedure':
				return b.group.forAccess('get')?.result ?? undefined;
			default:
				return undefined;
		}
	}

	/** The public variable that `object.Name` reads, for an object of a class of the project. */
	private fieldOf(e: Extract<Expression, { kind: 'MemberAccess' }>): TextSlot | undefined {
		const receiver = e.object ?? this.bound.withBlock(e)?.statement.object;
		const type = receiver && this.bound.typeOf(receiver);
		const module =
			type?.kind === 'object' && type.classModule && this.bound.module(type.classModule);
		const name = e.member.name.toLowerCase();
		return module
			? module.variables.find((v) => v.isPublic && v.name.toLowerCase() === name)
			: undefined;
	}

	/** The variable or field whose elements an index reads or writes, when it holds text. */
	private elementsOf(target: Expression): TextSlot | undefined {
		if (target.kind !== 'Name' && target.kind !== 'MemberAccess') return undefined;
		const { kind } = this.bound.typeOf(target);
		return kind === 'array' || kind === 'variant' ? this.slotOf(target) : undefined;
	}

	/**
	 * Only a place whose every use the translator sees: not a public field of an interface, nor a
	 * member that an event, an interface, a default member or a late-bound call reaches.
	 */
	private eligible(slot: TextSlot): boolean {
		if (!holdsText(slot.type)) return false;
		const proc = this.owners.get(slot as ParamSymbol) ?? this.results.get(slot as VariableSymbol);
		if (!proc) return !this.ofInterface(slot);
		// The indices of `Prop(i) = v` are plain values.
		if (proc.kind === 'PropertyLet' ? slot !== proc.params.at(-1) : proc.kind === 'PropertySet')
			return false;
		const { module, name } = proc;
		if (!module.perInstance) return true;
		if (implementedBy(module, name) || this.interfaces.has(module)) return false;
		const key = name.toLowerCase();
		if (
			proc.isPublic &&
			(this.late.reaches(name) || module.defaultMember?.name.toLowerCase() === key)
		)
			return false;
		// An event of the form, a control or a WithEvents variable calls `Source_Event`.
		return !name.includes('_');
	}

	/** A field that a class standing in for the interface has too. */
	private ofInterface(slot: TextSlot): boolean {
		return [...this.interfaces].some((m) => m.variables.includes(slot as VariableSymbol));
	}

	private flow(to: TextSlot | undefined, from: TextSlot | undefined): void {
		if (to && from && holdsText(to.type) && holdsText(from.type)) this.flows.push([to, from]);
	}

	private scan(proc: BoundProcedure): void {
		const site = (node: Expression | Statement): void => {
			const inv = this.bound.invocation(node);
			if (inv?.kind !== 'call') return;
			const callee = inv.group.forAccess('call') ?? inv.group.forAccess('get');
			inv.site.params.forEach((arg, i) => {
				const param = callee?.params[i];
				const from = arg?.expression ? this.slotOf(arg.expression) : undefined;
				this.flow(param, from);
				// What the procedure stores into a ByRef parameter reaches the caller's variable.
				if (param?.passing === 'ByRef' && arg?.passing === 'ref') this.flow(from, param);
			});
		};
		const visit = (e: Expression): void => {
			if (e.kind === 'CallOrIndex') site(e);
			forEachChild(e, visit as never);
		};
		forEachStatement(proc.declaration.body, (s) => {
			if (s.kind === 'Call') site(s);
			if (s.kind === 'Assignment') this.flow(this.targetOf(s.target), this.slotOf(s.value));
			forEachChild(s, visit as never);
		});
	}
}
