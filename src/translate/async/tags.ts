// What the translators say about the expressions they write, for asynchronous translations: which
// ones read a member that may wait, call a procedure of the project or create an object, and which
// can never be an object. `AwaitPass` places `await` by these notes once every module is written.
import type { Expression } from 'vba-interpreter/lang';
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	StaticType,
	VariableSymbol,
} from 'vba-interpreter/semantic';
import type { Expr, Stmt } from '../../ts/ast';
import { markedMember } from '../../order/default-members';
import type { ObjectFlow } from './flow';

/** What a value can be: never an object, an object whose members never wait, or any object. */
type Nature = 'plain' | 'steady' | 'object';

export class WaitTags {
	private readonly natures = new WeakMap<Expr, Nature>();
	/** The VBA expression each written one stands for. */
	private readonly written = new WeakMap<Expr, Expression>();
	private readonly sources = new WeakMap<Expr, Expr>();
	private readonly classes = new WeakMap<Expr, BoundModule>();
	/** Member reads, calls and stores on an object known only at run time. */
	readonly late = new WeakSet<Expr>();
	/** Calls and accessor reads and writes of the project's procedures. */
	readonly calls = new WeakMap<Expr, BoundProcedure>();
	/** Reads of an As New variable, which may create its object. */
	readonly creates = new WeakMap<Expr, BoundModule>();
	/** The elements and the fields of records among them. */
	readonly parts = new WeakSet<Expr>();
	/** As New variables passed ByRef: the cell itself. */
	readonly cells = new WeakMap<Expr, BoundModule>();
	/** Reads of a cell over a property of the host. */
	readonly hostCells = new WeakSet<Expr>();
	/** Local variables nothing but the statements of their procedure can change. */
	readonly locals = new WeakSet<Expr>();
	/** Stores through a ByRef Variant, with the Property Lets one can call: a default member. */
	readonly puts = new WeakMap<Expr, readonly BoundProcedure[]>();
	/** Assignments that Set wrote. */
	readonly sets = new WeakSet<Expr>();
	/** `this.Changed.raise(...)`. */
	readonly raises = new WeakSet<Expr>();
	/** The procedure each function body came from. */
	readonly bodies = new Map<readonly Stmt[], BoundProcedure>();
	/** The bodies of members that only pass on to a procedure: they wait when it does. */
	readonly wrappers = new WeakSet<readonly Stmt[]>();

	/** The Property Lets of default members, and the Gets that make them methods when they wait. */
	readonly lets: readonly BoundProcedure[];

	constructor(
		private readonly bound: BoundProgram,
		private readonly flow: ObjectFlow,
	) {
		this.lets = bound.modules.flatMap((m) => {
			const d = markedMember(m, 'defaultMember')?.group;
			return d?.let ? [d.let, ...(d.get ? [d.get] : [])] : [];
		});
	}

	/** Notes a store that may be a Let to the default member of an object of the project. */
	putsInto(out: Expr): void {
		if (this.lets.length > 0) this.puts.set(out, this.lets);
	}

	/** Notes the value of a translated VBA expression. */
	value(out: Expr, e: Expression, known: StaticType): void {
		this.written.set(out, e);
		const type = known.kind === 'variant' ? this.flow.typeOf(e) : known;
		if (type.kind === 'object') {
			this.natures.set(out, type.className?.toLowerCase() === 'collection' ? 'steady' : 'object');
			const module = type.classModule ? this.bound.module(type.classModule) : undefined;
			if (module?.perInstance) this.classes.set(out, module);
			if (module && (out.kind === 'index' || out.kind === 'member') && this.isPart(e)) {
				this.creates.set(out, module);
				this.parts.add(out);
			}
		} else this.natures.set(out, this.flow.mayBeObject(e) ? 'object' : 'plain');
	}

	/** Whether `e` is an element or a field of a record declared As New: made at once, `ready` later. */
	private isPart(e: Expression): boolean {
		const b =
			e.kind === 'CallOrIndex'
				? this.bound.binding(e.target)
				: e.kind === 'MemberAccess'
					? this.bound.binding(e)
					: undefined;
		if (b?.kind === 'udtField') return e.kind === 'MemberAccess' && b.field.isNew === true;
		return (
			e.kind === 'CallOrIndex' && !!b && 'symbol' in b && 'isNew' in b.symbol && b.symbol.isNew
		);
	}

	/** Notes the `Ref` to an element or a field declared As New, whose object the callee reads. */
	place(out: Expr, e: Expression): Expr {
		const type = this.isPart(e) ? this.bound.typeOf(e) : undefined;
		const module =
			type?.kind === 'object' && type.classModule && this.bound.module(type.classModule);
		if (module) this.cells.set(out, module);
		return out;
	}

	/** Whether a Variant expression can give an object. */
	mayBeObject(e: Expression): boolean {
		return this.flow.mayBeObject(e);
	}

	/** Whether an argument is, or is made from, an array that can have objects in it. */
	mayHoldObjects(out: Expr): boolean {
		const e = this.written.get(out);
		if (e) return this.flow.mayHoldObjects(e);
		return out.kind === 'call' && out.args.some((a) => this.mayHoldObjects(a));
	}

	/** `copy` holds what `source` gave (a const the value was kept in). */
	like(copy: Expr, source: Expr): void {
		this.sources.set(copy, source);
		const module = this.classes.get(source);
		if (module) this.classes.set(copy, module);
	}

	nature(e: Expr): Nature | undefined {
		return this.natures.get(e);
	}

	/** The expression a const was given, for its nature. */
	sourceOf(copy: Expr): Expr | undefined {
		return this.sources.get(copy);
	}

	/** A member read on `object`: a field of a class of the project never waits by itself. */
	member(out: Expr, object: Expr, name: string): void {
		if (this.nature(this.sourceOf(object) ?? object) === 'steady') return;
		const field = this.classes.get(object)?.members.get(name.toLowerCase());
		if (field && 'kind' in field && field.kind === 'variable') this.variable(out, field);
		else this.late.add(out);
	}

	/** Notes a read of `sym` when it is declared As New: the read may create its object. */
	variable(out: Expr, sym: VariableSymbol): void {
		const module = this.newClass(sym);
		if (module) this.creates.set(out, module);
	}

	/** The class of the project a variable declared As New makes an object of. */
	newClass(sym: VariableSymbol): BoundModule | undefined {
		return sym.isNew && sym.type.kind === 'object' && sym.type.classModule
			? this.bound.module(sym.type.classModule)
			: undefined;
	}
}
