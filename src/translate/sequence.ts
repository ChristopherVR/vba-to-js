// The parts of a statement whose order can show, in the order Office evaluates them (`src/order`)
// and in the order the TypeScript written for it does.
import { forEachChild, type Argument, type Expression } from 'vba-interpreter/lang';
import type { BoundProgram, Invocation } from 'vba-interpreter/semantic';
import {
	FOLLOWS,
	callsCode,
	callsIn,
	isPlain,
	leftWaits,
	waiting,
	argumentsOf,
	type ListKind,
	type Reads,
} from '../order/deferred';
import { isCall } from '../order/runs-code';

type Operand = Expression | null | undefined;

/** Asks about the translation of an expression. */
export interface Forms {
	/** `e` is read as a value where it stands, so that it matters when. */
	isRead(e: Expression): boolean;
	/** The argument at `e` becomes a reference: nothing is read before the call. */
	isReference(e: Expression): boolean;
}

/** Whether `e` is a division that may be one by zero. */
export const divides = (e: Expression): boolean =>
	e.kind === 'Binary' &&
	['/', '\\', 'Mod'].includes(e.operator) &&
	!(e.right.kind === 'NumberLiteral' && e.right.value !== 0);

/** A call of a procedure of the project, whose parameters convert what they are given. */
export type ProcedureCall = Extract<Invocation, { kind: 'call' }>;

export class Sequence {
	/** The calls of procedures among the parts. */
	readonly calls: ProcedureCall[] = [];
	private readonly out: Expression[] = [];
	private readonly done = new Set<Expression>();
	/** Variables that are read when the call has all its arguments. */
	private readonly waits = new Set<Expression>();

	constructor(
		private readonly bound: BoundProgram,
		private readonly forms: Forms,
		/** As Office does, or as JavaScript does. */
		private readonly office: boolean,
	) {}

	/** What was added so far. */
	get parts(): readonly Expression[] {
		return this.out;
	}

	add(e: Operand): this {
		if (e && !this.done.has(e) && !this.waits.has(e)) {
			this.done.add(e);
			this.part(e);
		}
		return this;
	}

	/** Adds `e`, whose order shows although it calls nothing: a place that may not be there. */
	place(e: Expression): this {
		this.add(e);
		if (!this.out.includes(e)) this.out.push(e);
		return this;
	}

	/** The arguments of a call and the object it is made on, before the call itself. */
	call(node: Expression | null, callee: Expression, args: readonly Argument[]): this {
		const inv = this.bound.invocation((node ?? callee) as Expression);
		const base = this.base(callee, inv?.kind);
		if (inv?.kind === 'call' && !inv.indexResult) this.calls.push(inv);
		if (!this.office) {
			this.add(base);
			// Named arguments are evaluated in the order of the parameters.
			if (args.some((a) => a.name) && (inv?.kind === 'call' || inv?.kind === 'library'))
				for (const a of inv.site.params) this.add(a?.expression);
			for (const a of args) this.add(a.value);
			return this;
		}
		const written = args.map((a) => a.value);
		if (inv?.kind === 'call' && !inv.indexResult) {
			const items = inv.site.params.map((a) => ({
				source: a?.expression,
				reads: a?.passing === 'ref' ? ('place' as const) : ('late' as const),
			}));
			// A variable in a ParamArray is passed itself.
			for (const [i, e] of inv.site.rest.entries())
				if (e && (inv.site.restPassing?.[i] === 'ref' || isPlain(this.bound, e))) this.wait(e);
			this.list([
				...items,
				...inv.site.rest.map((source) => ({ source, reads: 'now' as const })),
				...(inv.group.method?.params.at(-1)?.paramArray ? [FOLLOWS] : []),
			]);
		} else if (inv?.kind === 'library') {
			this.list(
				[
					...inv.site.params.map((a) => ({ source: a?.expression, reads: 'late' as const })),
					...inv.site.rest.map((source) => ({ source, reads: 'place' as const })),
				],
				argumentsOf(inv.entry.name),
			);
		}
		// A late-bound call is handed the variables themselves, which its procedure reads.
		if (inv?.kind === 'member')
			for (const e of written) if (e && isPlain(this.bound, e)) this.wait(e);
		// Whatever the binder did not match is evaluated as it is written.
		const late = callsCode(this.bound, written);
		if (!late && inv?.kind !== 'index') this.add(base);
		for (const e of written) this.add(e);
		for (const e of written) if (e && this.waits.delete(e)) this.add(e);
		return this.add(base);
	}

	/** The object of the property a store goes to. */
	object(e: Extract<Expression, { kind: 'CallOrIndex' }>): this {
		return this.add(this.base(e.target, this.bound.invocation(e)?.kind));
	}

	private wait(e: Expression): void {
		if (
			e.kind !== 'CallOrIndex' ||
			!callsCode(
				this.bound,
				e.args.map((a) => a.value),
			)
		)
			this.waits.add(e);
	}

	/** A list whose variables are read after its calls. */
	list(
		items: readonly { readonly source: Operand; readonly reads: Reads }[],
		kind: ListKind = 'argument',
	): this {
		const plan = this.office ? waiting(this.bound, items, kind) : null;
		const last: Operand[] = [];
		items.forEach(({ source }, i) => {
			const waits = plan?.[i] ?? 'run';
			if (waits === 'run') return void this.add(source);
			if (waits !== 'wait') for (const c of waits) this.add(c);
			last.push(source);
		});
		for (const e of last) this.add(e);
		return this;
	}

	/** What a call or an index is made on: the object of a method, or the array. */
	private base(callee: Expression, kind: string | undefined): Expression | null {
		if (kind === 'index' || kind === 'dynamic' || kind === undefined) return callee;
		return callee.kind === 'MemberAccess' &&
			this.bound.binding(callee.object ?? callee)?.kind !== 'module'
			? callee.object
			: null;
	}

	private part(e: Expression): void {
		if (this.forms.isReference(e)) {
			// Only the subscripts of the element are evaluated now.
			if (e.kind === 'CallOrIndex') for (const a of e.args) this.add(a.value);
			return;
		}
		switch (e.kind) {
			case 'Binary':
				if (this.office && leftWaits(this.bound, e))
					for (const c of callsIn(this.bound, e.right)) this.add(c);
				this.add(e.left).add(e.right);
				if (divides(e)) this.out.push(e);
				return;
			case 'CallOrIndex':
				this.call(e, e.target, e.args);
				break;
			default:
				forEachChild(e, (child) => void this.add(child as Expression));
		}
		if (isCall(this.bound, e) || e.kind === 'CallOrIndex' || this.forms.isRead(e)) this.out.push(e);
	}
}
