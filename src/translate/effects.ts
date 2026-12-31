// What running a call can do to the rest of its statement: whether the order of two parts of it
// can show. A procedure that only works with its own variables can run before or after any other.
import { forEachChild, type Expression, type Statement } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProcedure,
	type BoundProgram,
	type ParamSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import { isWritten } from '../order/with-writes';
import { reachable } from './run-facts';
import { rewritten } from './stable';

type Node = Expression | Statement;
type Place = VariableSymbol | ParamSymbol;

/** Statements that reach outside the program, or leave the procedure in a way that shows. */
const OUTWARD: ReadonlySet<string> = new Set([
	...['Print', 'RaiseEvent', 'Error', 'End', 'Stop', 'Open', 'Close', 'Get', 'Put', 'Input'],
	...['LineInput', 'Write', 'Seek', 'Lock', 'Unlock', 'Width', 'Reset', 'Kill'],
]);

/** Library functions whose answer, or what they leave behind, depends on when they run. */
const ORDERED = /^(?:Rnd|Randomize|Dir\$?|Timer|Now|Time\$?|Date\$?|FreeFile|Beep|Input[B$]*)$/;

/** What running something does. */
interface Effect {
	/** Reaches outside, or runs code nobody can name. */
	outward: boolean;
	/** The variables it sets that outlive it. */
	readonly writes: Set<Place>;
	/** Uses a variable that something sets while the program runs. */
	reads: boolean;
}

const outlives = (v: Place): boolean => 'scope' in v && v.scope !== 'local';

export class Effects {
	private readonly own = new Map<BoundProcedure, Effect>();
	private readonly all = new Map<BoundProcedure, Effect>();
	private readonly nodes = new WeakMap<Expression, Effect>();

	constructor(private readonly bound: BoundProgram) {}

	/** Whether running the calls of `e` can change the variable `place`. */
	changes(e: Expression, place: Place): boolean {
		const effect = this.of(e);
		if (effect.writes.has(place)) return true;
		// Code nobody can name reaches every variable but the locals nothing refers to.
		return effect.outward && this.isUnknown(e) && (outlives(place) || place.usage.passedByRef);
	}

	/** Whether it can show which of two calls runs first. */
	conflict(a: Expression, b: Expression): boolean {
		const [x, y] = [this.of(a), this.of(b)];
		const active = (e: Effect) => e.outward || e.writes.size > 0;
		return (active(x) && (active(y) || y.reads)) || (active(y) && x.reads);
	}

	/** Whether it shows outside `e` that it ran. */
	shows(e: Expression): boolean {
		const effect = this.of(e);
		return effect.outward || effect.writes.size > 0;
	}

	/** What evaluating `e` does, everything in it included. */
	private of(e: Expression): Effect {
		let effect = this.nodes.get(e);
		if (!effect) {
			effect = { outward: false, writes: new Set(), reads: false };
			this.nodes.set(e, effect);
			this.visit(e, effect);
		}
		return effect;
	}

	private isUnknown(e: Expression): boolean {
		let found = false;
		const visit = (n: Expression): void => {
			const kind = this.bound.binding(n)?.kind;
			const inv = n.kind === 'CallOrIndex' ? this.bound.invocation(n)?.kind : undefined;
			found ||= kind === 'member' || kind === 'dynamic' || inv === 'member' || inv === 'dynamic';
			for (const p of this.called(n))
				for (const q of reachable([p]))
					found ||= q.facts.dynamic || q.facts.implicitCalls || q.facts.raisesEvents;
			if (!found) forEachChild(n, visit as never);
		};
		visit(e);
		return found && this.bound.modules.some((m) => m.perInstance && m.kind !== 'document');
	}

	/** The class `n` can make an object of: with New, or by using a variable declared `As New`. */
	private made(n: Node): string | undefined {
		if (n.kind === 'New') return n.type.name;
		const b =
			n.kind === 'Name' && !('oldPath' in n) ? this.bound.binding(n as Expression) : undefined;
		if (b?.kind !== 'variable' || !b.symbol.isNew || b.symbol.type.kind !== 'object') return;
		return b.symbol.type.classModule ?? undefined;
	}

	/** The procedures `n` itself runs, whichever way it names them. */
	private called(n: Node): BoundProcedure[] {
		const made = this.made(n);
		if (made !== undefined) {
			const module = this.bound.module(made.replace(/^vbaproject\./i, ''));
			const own = module?.groups.get('class_initialize')?.any;
			return own ? [own] : [];
		}
		const inv = n.kind === 'CallOrIndex' || n.kind === 'Call' ? this.bound.invocation(n) : null;
		const b =
			n.kind === 'Name' || n.kind === 'MemberAccess'
				? this.bound.binding(n as Expression)
				: undefined;
		const group = inv?.kind === 'call' ? inv.group : b?.kind === 'procedure' ? b.group : null;
		return group?.reader ? [group.reader] : [];
	}

	/** Adds what `n` does to `into`; with `body`, the procedures it calls are counted elsewhere. */
	private visit(n: Node, into: Effect, body?: Set<Node>): void {
		if (body?.has(n)) return;
		body?.add(n);
		if (OUTWARD.has(n.kind) || 'oldPath' in n) into.outward = true;
		const written = n.kind === 'Assignment' ? [n.target] : rewritten(n as Statement);
		for (const target of written) this.store(target, into);
		if (n.kind === 'Name' || n.kind === 'MemberAccess' || n.kind === 'DictionaryAccess') {
			const b = this.bound.binding(n as Expression);
			if (b?.kind === 'variable') into.reads ||= outlives(b.symbol) && isWritten(this.bound, b.symbol);
			else if (b?.kind === 'param') into.reads ||= !body && b.symbol.passing === 'ByRef';
			else if (['member', 'dynamic', 'hostGlobal', 'documentObject'].includes(b?.kind ?? ''))
				into.outward = true;
			else if (b?.kind === 'errMember' || b?.kind === 'libraryObject') into.outward = true;
			else if (b?.kind === 'libraryFunction' && ORDERED.test(b.entry.name)) into.outward = true;
			else if (n.kind === 'DictionaryAccess') into.outward = true;
		}
		const inv = n.kind === 'CallOrIndex' || n.kind === 'Call' ? this.bound.invocation(n) : null;
		if (inv?.kind === 'library')
			into.outward ||= inv.entry.async === true || ORDERED.test(inv.entry.name);
		else if (inv?.kind === 'declare') into.outward = true;
		else if (inv?.kind === 'call') {
			const { params } = inv.group.reader ?? { params: [] };
			inv.site.params.forEach((a, i) => {
				const param = params[i];
				if (a?.passing === 'ref' && a.expression && (!param || this.isWritten(param)))
					this.store(a.expression, into);
			});
		}
		if (!body) for (const p of this.called(n)) this.merge(this.running(p), into);
		forEachChild(n as never, ((child: Node) => this.visit(child, into, body)) as never);
	}

	/** Whether the procedure of a ByRef parameter may set the variable it is given. */
	private isWritten(p: ParamSymbol): boolean {
		return isWritten(this.bound, p) || !!p.paramArray;
	}

	private store(target: Expression, into: Effect): void {
		for (let e: Expression | null = target; e;) {
			const b = this.bound.binding(e);
			if (b?.kind === 'variable' || b?.kind === 'implicit' || b?.kind === 'param') {
				into.writes.add(b.symbol);
				return;
			}
			if (b?.kind === 'result') return;
			if (e.kind === 'CallOrIndex') e = e.target;
			else if (e.kind === 'MemberAccess')
				e = e.object ?? this.bound.withBlock(e)?.statement.object ?? null;
			else break;
		}
		into.outward = true;
	}

	private merge(from: Effect, into: Effect): void {
		into.outward ||= from.outward;
		into.reads ||= from.reads;
		for (const v of from.writes) into.writes.add(v);
	}

	/** What calling `p` does, with all it calls: its own variables are gone afterwards. */
	private running(p: BoundProcedure): Effect {
		let out = this.all.get(p);
		if (out) return out;
		out = { outward: false, writes: new Set(), reads: false };
		this.all.set(p, out);
		for (const q of reachable([p])) {
			const own = this.body(q);
			out.outward ||= own.outward || q.facts.raisesEvents || q.facts.implicitCalls;
			out.reads ||= own.reads;
			for (const v of own.writes) if (outlives(v)) out.writes.add(v);
		}
		return out;
	}

	/** What the statements of `q` do, but for the procedures they call. */
	private body(q: BoundProcedure): Effect {
		let own = this.own.get(q);
		if (own) return own;
		own = { outward: false, writes: new Set(), reads: false };
		this.own.set(q, own);
		const seen = new Set<Node>();
		forEachStatement(q.declaration.body, (n) => this.visit(n, own as Effect, seen));
		return own;
	}
}
