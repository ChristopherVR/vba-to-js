// Which procedures of a project wait. A pass over the written modules says, for each procedure,
// whether it awaits something by itself (a member of the host, a dialog, a file) and which other
// procedures it calls; a procedure that calls a waiting one waits too, to a fixed point.
import type { BoundModule, BoundProcedure, BoundProgram } from 'vba-interpreter/semantic';
import { markedMember } from '../../order/default-members';
import { implementedBy } from '../members';

/** What can wait: a procedure, a nested function of one, or the end of objects' lives. */
export type Unit = object;

/** Every Class_Terminate and UserForm_Terminate of the project: an object can be dropped anywhere. */
const TERMINATE: Unit = { kind: 'terminate' };

/** A call by a name only: which members of the project's classes it may reach. */
type LateName = string;

export class WaitPlan {
	private readonly direct = new Set<Unit>();
	private readonly callees = new Map<Unit, Set<Unit>>();
	private readonly late = new Map<Unit, Set<LateName>>();
	private waiting = new Set<Unit>();
	/** A `Debug.Print` leaves its line open somewhere, which must survive an await. */
	keepsLines = false;

	constructor(private readonly bound: BoundProgram) {
		for (const p of bound.procedures()) {
			const own = p.module.kind === 'form' ? 'userform_terminate' : 'class_terminate';
			if (p.module.perInstance && p.name.toLowerCase() === own) this.calls(TERMINATE, p);
			// A call through an interface awaits when any implementation does.
			for (const other of this.declarations(p)) {
				this.calls(p, other);
				this.calls(other, p);
			}
		}
	}

	private declarations(p: BoundProcedure): BoundProcedure[] {
		const iface = implementedBy(p.module, p.name);
		const group = iface?.groups.get(p.name.slice(iface.name.length + 1).toLowerCase());
		if (!group) return [];
		const declared =
			p.kind === 'PropertySet' ? group.set : p.kind === 'PropertyLet' ? group.let : group.reader;
		return declared ? [declared] : [];
	}

	private add<T>(map: Map<Unit, Set<T>>, from: Unit, to: T): void {
		let set = map.get(from);
		if (!set) map.set(from, (set = new Set()));
		set.add(to);
	}

	/** Notes that `from` calls `to`; whether the call must be awaited. */
	calls(from: Unit, to: Unit): boolean {
		this.add(this.callees, from, to);
		return this.waiting.has(to);
	}

	/** Notes that `from` awaits something that is not a procedure of the project. */
	waits(from: Unit): void {
		this.direct.add(from);
	}

	/** Notes a call by name, `''` for a default member and `'*'` for any member. */
	reaches(from: Unit, name: LateName): void {
		this.add(this.late, from, name.toLowerCase());
	}

	has(unit: Unit): boolean {
		return this.waiting.has(unit);
	}

	/** Whether creating an object of `module` waits: a form always does, for its host object. */
	creates(from: Unit, module: BoundModule): boolean {
		if (module.kind === 'form') {
			this.formEvents(from, 'initialize');
			return true;
		}
		const init = module.groups.get('class_initialize')?.method;
		return !!init && this.calls(from, init);
	}

	/** Notes that `from` waits for a form, whose lifecycle handlers `events` it may run. */
	formEvents(from: Unit, ...events: readonly string[]): void {
		this.waits(from);
		for (const event of events) this.reaches(from, `userform_${event}`);
	}

	/** Whether dropping a reference may wait. */
	terminates(from: Unit): boolean {
		return this.calls(from, TERMINATE);
	}

	/** Spreads waiting to the callers; whether anything changed. */
	solve(): boolean {
		const callers = new Map<Unit, Unit[]>();
		for (const [from, targets] of this.callees)
			for (const to of targets) callers.set(to, [...(callers.get(to) ?? []), from]);
		const next = new Set(this.direct);
		const work = [...next];
		for (let unit = work.pop(); unit; unit = work.pop())
			for (const caller of callers.get(unit) ?? [])
				if (!next.has(caller)) {
					next.add(caller);
					work.push(caller);
				}
		const changed = next.size !== this.waiting.size;
		this.waiting = next;
		return changed;
	}

	/**
	 * The waiting procedures that can call themselves, directly or through others. Awaiting
	 * unwinds JavaScript's stack, so nothing else would stop an endless recursion.
	 */
	recursive(): ReadonlySet<Unit> {
		const members = new Map<string, BoundProcedure[]>();
		const any: BoundProcedure[] = [];
		const add = (name: string, p: BoundProcedure | null | undefined) => {
			if (p) members.set(name, [...(members.get(name) ?? []), p]);
		};
		for (const m of this.bound.modules) {
			if (!m.perInstance) continue;
			for (const group of m.groups.values())
				for (const p of [group.method, group.get, group.let, group.set]) {
					add(group.name.toLowerCase(), p);
					if (p) any.push(p);
				}
			const byDefault = markedMember(m, 'defaultMember')?.group;
			for (const p of [byDefault?.reader, byDefault?.let, markedMember(m, 'newEnum')?.group.reader])
				add('', p);
			for (const handlers of m.eventHandlers.values())
				for (const [event, p] of handlers) add(`event:${event}`, p);
		}
		const next = (unit: Unit): Unit[] => [
			...(this.callees.get(unit) ?? []),
			...[...(this.late.get(unit) ?? [])].flatMap((n) =>
				n === '*' ? any : (members.get(n) ?? []),
			),
		];
		return cyclic([...this.waiting], next);
	}
}

/** The nodes of a graph on a cycle (Tarjan's components, without recursion). */
function cyclic(nodes: readonly Unit[], next: (n: Unit) => readonly Unit[]): ReadonlySet<Unit> {
	const index = new Map<Unit, number>();
	const low = new Map<Unit, number>();
	const onStack = new Set<Unit>();
	const stack: Unit[] = [];
	const out = new Set<Unit>();
	const visit = (root: Unit): void => {
		const frames: { node: Unit; targets: readonly Unit[]; at: number }[] = [];
		const enter = (node: Unit): void => {
			index.set(node, index.size);
			low.set(node, index.get(node) as number);
			stack.push(node);
			onStack.add(node);
			frames.push({ node, targets: next(node), at: 0 });
		};
		const lower = (node: Unit, value: number) =>
			low.set(node, Math.min(low.get(node) as number, value));
		enter(root);
		for (let f = frames.at(-1); f; f = frames.at(-1)) {
			const target = f.targets[f.at++];
			if (target) {
				if (target === f.node) out.add(target);
				if (!index.has(target)) enter(target);
				else if (onStack.has(target)) lower(f.node, index.get(target) as number);
				continue;
			}
			frames.pop();
			const parent = frames.at(-1);
			if (parent) lower(parent.node, low.get(f.node) as number);
			if (low.get(f.node) !== index.get(f.node)) continue;
			const component = stack.splice(stack.indexOf(f.node));
			for (const n of component) {
				onStack.delete(n);
				if (component.length > 1) out.add(n);
			}
		}
	};
	for (const n of nodes) if (!index.has(n)) visit(n);
	return out;
}
