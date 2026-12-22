// How many dimensions each array of the project has. VBA declares `a()` without saying, and a
// TypeScript type must: an index, a ReDim or a fixed array on the other end of a call or an
// assignment tells. Arrays that a call or an assignment joins have the same number.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type BoundProgram,
	type ParamSymbol,
	type StaticType,
	type UdtFieldSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';

type ArraySlot = VariableSymbol | ParamSymbol | UdtFieldSymbol;

export class ArrayRanks {
	private readonly joined = new Map<ArraySlot, ArraySlot>();
	/** The numbers of dimensions seen for the arrays a slot stands for. */
	private readonly seen = new Map<ArraySlot, Set<number>>();

	constructor(private readonly bound: BoundProgram) {
		for (const proc of bound.procedures()) this.scan(proc);
	}

	/** The type of a place, with the number of dimensions its declaration leaves out. */
	typed(slot: ArraySlot): StaticType {
		const { type } = slot;
		if (type.kind !== 'array' || type.rank !== null) return type;
		const ranks = this.seen.get(this.root(slot));
		const [rank] = ranks?.size === 1 ? ranks : [];
		return rank === undefined ? type : { ...type, rank };
	}

	/** Whether an argument has another number of dimensions than its parameter is declared with. */
	differ(param: ParamSymbol, argument: Expression): boolean {
		const slot = param.type.kind === 'array' ? this.slotOf(argument) : undefined;
		return !!slot && dimensions(this.typed(slot)) !== dimensions(this.typed(param));
	}

	/** Whether an index names more dimensions than the array's type says: it had several. */
	exceeds(target: Expression, indices: number): boolean {
		const slot = this.slotOf(target);
		return !!slot && indices > dimensions(this.typed(slot));
	}

	private root(slot: ArraySlot): ArraySlot {
		let at = slot;
		for (let next = this.joined.get(at); next; next = this.joined.get(at)) at = next;
		return at;
	}

	private note(slot: ArraySlot | undefined, rank: number): void {
		if (!slot || rank < 1) return;
		const root = this.root(slot);
		const ranks = this.seen.get(root) ?? new Set();
		this.seen.set(root, ranks.add(rank));
	}

	private join(a: ArraySlot | undefined, b: ArraySlot | undefined): void {
		for (const slot of [a, b])
			if (slot?.type.kind === 'array' && slot.type.rank !== null) this.note(slot, slot.type.rank);
		if (!a || !b) return;
		const [from, to] = [this.root(a), this.root(b)];
		if (from === to) return;
		this.joined.set(from, to);
		for (const rank of this.seen.get(from) ?? []) this.note(to, rank);
	}

	/** The array variable, parameter, result or field an expression names. */
	private slotOf(e: Expression): ArraySlot | undefined {
		if (e.kind === 'CallOrIndex') {
			const inv = this.bound.invocation(e);
			return inv?.kind === 'call' && !inv.indexResult
				? array(inv.group.forAccess('get')?.result)
				: undefined;
		}
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return undefined;
		const b = this.bound.binding(e);
		switch (b?.kind) {
			case 'variable':
			case 'implicit':
			case 'param':
				return array(b.symbol);
			case 'udtField':
				return array(b.field);
			case 'result':
				return array(b.procedure.result);
			case 'procedure':
				return array(b.group.forAccess('get')?.result);
			default:
				return undefined;
		}
	}

	private scan(proc: BoundProcedure): void {
		const site = (node: Expression | Statement): void => {
			const inv = this.bound.invocation(node);
			if (inv?.kind !== 'call') return;
			const callee = inv.group.forAccess('call') ?? inv.group.forAccess('get');
			inv.site.params.forEach((arg, i) => {
				const param = callee?.params[i];
				if (param && !param.paramArray && arg?.expression)
					this.join(array(param), this.slotOf(arg.expression));
			});
		};
		const visit = (e: Expression): void => {
			if (e.kind === 'CallOrIndex') {
				site(e);
				if (this.bound.invocation(e)?.kind === 'index')
					this.note(this.slotOf(e.target), e.args.length);
			}
			forEachChild(e, visit as never);
		};
		forEachStatement(proc.declaration.body, (s) => {
			if (s.kind === 'Call') site(s);
			if (s.kind === 'Assignment') this.join(this.slotOf(s.target), this.slotOf(s.value));
			if (s.kind === 'ReDim')
				for (const c of s.clauses) this.note(this.slotOf(c.target), c.bounds.length);
			forEachChild(s, visit as never);
		});
	}
}

const dimensions = (t: StaticType): number => (t.kind === 'array' ? (t.rank ?? 1) : 0);

const array = <T extends ArraySlot>(slot: T | null | undefined): T | undefined =>
	slot?.type.kind === 'array' ? slot : undefined;
