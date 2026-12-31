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
import { markedMember } from '../order/default-members';
import { implementedBy } from './members';

type MemberAccess = Extract<Expression, { kind: 'MemberAccess' }>;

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
		for (const e of taken) for (const slot of [this.slotOf(e), ...this.lateSlots(e)]) add(slot);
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
		// Reading a Variant of an object copies it, which makes the null string an empty one.
		if (e.kind === 'MemberAccess' && this.bound.binding(e)?.kind === 'member') return false;
		const slot = this.slotOf(e);
		return !!slot && !isString(slot.type) && this.slots.has(slot);
	}

	/**
	 * The Strings and results of the project's classes that a member may be, read from an object of
	 * unknown class. A Variant that is a variable of a class comes as a copy without the null string.
	 */
	lateSlots(e: Expression): TextSlot[] {
		if (e.kind === 'Paren') return this.lateSlots(e.expression);
		if (e.kind === 'CallOrIndex')
			return this.bound.invocation(e)?.kind === 'member' ? this.lateSlots(e.target) : [];
		if (e.kind !== 'MemberAccess' || this.bound.binding(e)?.kind !== 'member') return [];
		if (this.moduleOf(e)) return [];
		const name = e.member.name.toLowerCase();
		return this.bound.modules.flatMap((m): TextSlot[] => {
			if (!m.perInstance) return [];
			const field = m.variables.find((v) => v.isPublic && v.name.toLowerCase() === name);
			if (field) return isString(field.type) ? [field] : [];
			const reader = m.groups.get(name)?.reader;
			return reader?.isPublic && reader.result && holdsText(reader.result.type)
				? [reader.result]
				: [];
		});
	}

	/** Whether an expression reads a Variant that is a public variable of a class, from an object. */
	isCopy(e: Expression): boolean {
		if (e.kind !== 'MemberAccess' || this.bound.binding(e)?.kind !== 'member') return false;
		const name = e.member.name.toLowerCase();
		const module = this.moduleOf(e);
		return (module ? [module] : this.bound.modules.filter((m) => m.perInstance)).some((m) =>
			m.variables.some((v) => v.isPublic && v.name.toLowerCase() === name && mayBeVariant(v.type)),
		);
	}

	/** Whether what a late-bound read gives tells the null string apart. */
	holdsLate(e: Expression): boolean {
		const slots = this.lateSlots(e);
		return slots.length > 0 && slots.every((slot) => this.slots.has(slot));
	}

	/** Whether an object of unknown class can give the null string where it is indexed or called. */
	defaultMayBeNull(target: Expression): boolean {
		const type = this.bound.typeOf(target);
		if (type.kind === 'object' && type.className !== null && !type.classModule) return false;
		return this.bound.modules.some((m) => {
			const result = m.perInstance
				? markedMember(m, 'defaultMember')?.group.reader?.result
				: undefined;
			return !!result && holdsText(result.type);
		});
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

	/** The class of the project that the object of `object.Name` is declared as. */
	private moduleOf(e: MemberAccess): BoundModule | undefined {
		const receiver = e.object ?? this.bound.withBlock(e)?.statement.object;
		const type = receiver && this.bound.typeOf(receiver);
		return type?.kind === 'object' && type.classModule
			? (this.bound.module(type.classModule) ?? undefined)
			: undefined;
	}

	/** The public variable that `object.Name` reads, for an object of a class of the project. */
	private fieldOf(e: MemberAccess): TextSlot | undefined {
		const module = this.moduleOf(e);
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
		if (proc.isPublic && module.defaultMember?.name.toLowerCase() === key) return false;
		// What a member gives says that it can be null; a parameter takes what VBA passes.
		if (proc.isPublic && this.late.reaches(name) && slot !== proc.result) return false;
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
			if (s.kind === 'Assignment') {
				const to = this.targetOf(s.target);
				for (const from of [this.slotOf(s.value), ...this.lateSlots(s.value)]) this.flow(to, from);
			}
			forEachChild(s, visit as never);
		});
	}
}
