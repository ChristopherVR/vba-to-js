// The null string. VBA tells `vbNullString`, an unassigned String and a cancelled InputBox from ""
// only through StrPtr, so an ordinary String is a plain `string`. In a project that takes the
// StrPtr of a String variable, that variable, and the variables, parameters and function results
// it gets its text from, are `NullableString`: null stands for the null string, and any other
// read of them is `name ?? ''`.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type BoundProgram,
	type ParamSymbol,
	type StaticType,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { call, lit, str, type Expr } from '../ts/ast';
import type { ExpressionTranslator } from './expressions';
import { implementedBy } from './members';

/** A place of the project that can hold the null string. */
export type TextSlot = VariableSymbol | ParamSymbol;

const isString = (t: StaticType | undefined): boolean =>
	t?.kind === 'scalar' && t.name === 'String' && t.enumName === null && !t.fixedLength;

export class NullText {
	private readonly slots = new Set<TextSlot>();
	/** `[to, from]`: `to` receives the text of `from`. */
	private readonly flows: [TextSlot, TextSlot][] = [];
	private readonly owners = new Map<ParamSymbol, BoundProcedure>();
	private readonly results = new Map<VariableSymbol, BoundProcedure>();

	constructor(
		private readonly bound: BoundProgram,
		taken: readonly Expression[],
		excluded: ReadonlySet<TextSlot>,
	) {
		if (taken.length === 0) return;
		for (const proc of bound.procedures()) {
			for (const p of proc.params) this.owners.set(p, proc);
			if (proc.result) this.results.set(proc.result, proc);
		}
		for (const proc of bound.procedures()) this.scan(proc);
		const add = (slot: TextSlot | undefined): boolean => {
			if (!slot || this.slots.has(slot) || excluded.has(slot) || !this.eligible(slot)) return false;
			this.slots.add(slot);
			return true;
		};
		for (const e of taken) add(this.slotOf(e));
		for (let changed = true; changed;) {
			changed = false;
			for (const [to, from] of this.flows) if (this.slots.has(to) && add(from)) changed = true;
		}
	}

	has(slot: TextSlot | null | undefined): boolean {
		return !!slot && this.slots.has(slot);
	}

	/** Whether an expression reads a place that can hold the null string. */
	reads(e: Expression): boolean {
		return this.slots.size > 0 && this.has(this.slotOf(e));
	}

	/** The variable, parameter or function result an expression names, if it is one. */
	private slotOf(e: Expression): TextSlot | undefined {
		if (e.kind === 'Paren') return this.slotOf(e.expression);
		if (e.kind === 'CallOrIndex') {
			const inv = this.bound.invocation(e);
			if (inv?.kind !== 'call' || inv.indexResult) return undefined;
			return inv.group.forAccess('get')?.result ?? undefined;
		}
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return undefined;
		const b = this.bound.binding(e);
		switch (b?.kind) {
			case 'variable':
			case 'implicit':
			case 'param':
				return b.symbol;
			case 'result':
				return b.procedure.result ?? undefined;
			case 'procedure':
				return b.group.forAccess('get')?.result ?? undefined;
			default:
				return undefined;
		}
	}

	/**
	 * Only a place whose every use the translator sees: not a public member of a class or anything
	 * an event, an interface or a late-bound call reaches.
	 */
	private eligible(slot: TextSlot): boolean {
		if (!isString(slot.type)) return false;
		const proc = this.owners.get(slot as ParamSymbol) ?? this.results.get(slot as VariableSymbol);
		if (!proc) return !('scope' in slot) || slot.scope !== 'instance' || !slot.isPublic;
		if (proc.kind !== 'Function' && proc.kind !== 'Sub') return false;
		const { module, name } = proc;
		if (!module.perInstance) return true;
		if (proc.isPublic || implementedBy(module, name)) return false;
		// An event of the form, a control or a WithEvents variable calls `Source_Event`.
		return !name.includes('_');
	}

	private flow(to: TextSlot | undefined, from: TextSlot | undefined): void {
		if (to && from && isString(to.type) && isString(from.type)) this.flows.push([to, from]);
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
			if (s.kind === 'Assignment') this.flow(this.slotOf(s.target), this.slotOf(s.value));
			forEachChild(s, visit as never);
		});
	}
}

/** `name ?? ''`: the text of a place that can hold the null string. */
export const plainText = (place: Expr): Expr => ({
	kind: 'binary',
	op: '??',
	left: place,
	right: str(''),
});

/** The null string or the text an expression gives, where it can give the null string. */
export function nullableText(x: ExpressionTranslator, e: Expression): Expr | undefined {
	if (e.kind === 'Paren') return nullableText(x, e.expression);
	if (x.ctx.facts.nullText.reads(e)) return x.place(e);
	const { bound } = x.ctx;
	if (e.kind === 'CallOrIndex') {
		const inv = bound.invocation(e);
		if (inv?.kind === 'library' && inv.entry.name === 'InputBox') {
			const asked = x.expr(e);
			if (asked.kind === 'call') return call(x.helper('InputBoxText'), asked.args);
		}
		return undefined;
	}
	if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return undefined;
	const b = bound.binding(e);
	return b?.kind === 'libraryConstant' && b.entry.name === 'vbNullString'
		? x.helper('NullString')
		: undefined;
}

/** The value stored into a slot, where the slot can hold the null string and the value give it. */
export const nullableStore = (
	x: ExpressionTranslator,
	slot: TextSlot | null | undefined,
	value: Expression,
): Expr | undefined => (x.ctx.facts.nullText.has(slot) ? nullableText(x, value) : undefined);

/** What a variable that can hold the null string starts with. */
export const NULL_TEXT = lit('null');
