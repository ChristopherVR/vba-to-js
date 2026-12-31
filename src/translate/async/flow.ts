// Which Variants can hold an object. VBA's Let reads the default member of an object, so a
// Variant holds one only when Set stores it, when a call or a loop over objects hands it over, or
// when an array it is given has objects in it. Reading a Variant that never holds an object waits
// for nothing, so arithmetic on plain values stays synchronous in asynchronous translations.
import type {
	Argument,
	DictionaryAccess,
	Expression,
	MemberAccess,
	Statement,
} from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	basicAssignment,
	forEachStatement,
	type BoundModule,
	type BoundProcedure,
	type BoundProgram,
	type PropertyGroup,
	type StaticType,
	type VariableSymbol,
} from 'vba-interpreter/semantic';
import type { ProgramFacts } from '../analysis';
import { markedMember, mayHold } from '../../order/default-members';
import { implementedBy } from '../members';
import { refinedType } from '../typing';

/** A place values flow through: a variable, a parameter, a result, a field, or `KEPT`. */
type Place = object;

/** What the project puts into collections and passes to members known only at run time. */
const KEPT: Place = { kind: 'kept' };

const isCollection = (t: StaticType): boolean =>
	t.kind === 'object' && t.className?.toLowerCase() === 'collection';

const holdsObjects = (t: StaticType): boolean =>
	t.kind === 'object' || (t.kind === 'array' && holdsObjects(t.element));

export class ObjectFlow {
	/** Places whose value can be an object. */
	private readonly values = new Set<Place>();
	/** Places whose value can be an array with objects in it. */
	private readonly items = new Set<Place>();

	constructor(
		private readonly bound: BoundProgram,
		private readonly facts: ProgramFacts,
	) {
		for (const m of bound.modules)
			for (const handlers of m.eventHandlers.values())
				for (const p of handlers.values()) this.open(p);
		for (const p of facts.late.members) this.open(p);
		for (let size = -1; size !== this.values.size + this.items.size;) {
			size = this.values.size + this.items.size;
			for (const p of bound.procedures()) this.procedure(p);
		}
	}

	/** The type of `e`, of a field too when its class is only known from the declarations. */
	typeOf(e: Expression): StaticType {
		const t = refinedType(this.bound, e);
		return t.kind === 'variant' ? (this.field(e)?.type ?? t) : t;
	}

	/** The variable a member access reads from an object of the project. */
	private field(e: Expression): VariableSymbol | undefined {
		if (e.kind === 'Paren') return this.field(e.expression);
		if (e.kind !== 'MemberAccess') return undefined;
		const b = this.bound.binding(e);
		if (b?.kind !== 'member') return undefined;
		const object = this.receiver(e);
		const t = object ? this.typeOf(object) : b.objectType;
		const m =
			t.kind === 'object' && t.classModule
				? this.bound.module(t.classModule)?.members.get(b.name.toLowerCase())
				: undefined;
		return m && 'kind' in m && m.kind === 'variable' ? m : undefined;
	}

	/** Whether the value of `e` can be an object. */
	mayBeObject(e: Expression): boolean {
		const t = this.typeOf(e);
		if (t.kind !== 'variant') return t.kind === 'object';
		return this.reads(e, this.values);
	}

	/** Whether `e` can be an array that has objects in it. */
	mayHoldObjects(e: Expression): boolean {
		const t = this.typeOf(e);
		if (t.kind === 'scalar' || t.kind === 'udt' || t.kind === 'object') return false;
		return holdsObjects(t) || this.reads(e, this.items);
	}

	private reads(e: Expression, set: ReadonlySet<Place>): boolean {
		switch (e.kind) {
			case 'Paren':
				return this.reads(e.expression, set);
			case 'New':
				return true;
			case 'DictionaryAccess':
				return this.keeps(this.receiver(e), set);
			case 'Name':
			case 'MemberAccess': {
				const place = this.place(e);
				return place === undefined ? this.external(e) : place !== null && set.has(place);
			}
			case 'CallOrIndex':
				return this.call(e, set);
			default:
				return false;
		}
	}

	private receiver(e: MemberAccess | DictionaryAccess): Expression | null {
		return e.object ?? this.bound.withBlock(e)?.statement.object ?? null;
	}

	/** An unknown object gives anything; a Collection what the project put in. */
	private keeps(object: Expression | null, set: ReadonlySet<Place>): boolean {
		return !object || !isCollection(this.typeOf(object)) || set.has(KEPT);
	}

	/** Whether a name with no place of the project is reached at run time. */
	private external(e: Expression): boolean {
		const b = this.bound.binding(e);
		if (b?.kind === 'member')
			return !(isCollection(b.objectType) && b.name.toLowerCase() === 'count');
		if (b?.kind === 'libraryFunction') return b.entry.mayReturnObject;
		return ['hostGlobal', 'documentObject', 'dynamic', 'class', 'me'].includes(b?.kind ?? '');
	}

	private call(e: Extract<Expression, { kind: 'CallOrIndex' }>, set: ReadonlySet<Place>): boolean {
		const inv = this.bound.invocation(e);
		switch (inv?.kind) {
			case 'call': {
				const result = inv.group.reader?.result;
				if (!result) return false;
				return set.has(result) || (inv.indexResult === true && this.items.has(result));
			}
			case 'library': {
				const { name } = inv.entry;
				const any = () => e.args.some((a) => a.value && this.anyObject(a.value));
				if (name === 'Array') return set === this.items && any();
				if (['IIf', 'Choose', 'Switch', 'CVar'].includes(name)) return any();
				return inv.entry.mayReturnObject;
			}
			case 'index':
				return holdsObjects(this.typeOf(e.target)) || this.mayHoldObjects(e.target);
			case 'declare':
				return false;
			case 'member':
				return e.target.kind === 'MemberAccess' ? this.keeps(this.receiver(e.target), set) : true;
			default: {
				const t = this.typeOf(e.target);
				if (t.kind === 'object') return this.keeps(e.target, set);
				return this.mayBeObject(e.target) || this.mayHoldObjects(e.target);
			}
		}
	}

	private anyObject(e: Expression): boolean {
		return this.mayBeObject(e) || this.mayHoldObjects(e);
	}

	/** Where the value a name reads is kept: null when it can hold no object, undefined unknown. */
	private place(e: Expression): Place | null | undefined {
		if (e.kind === 'Paren') return this.place(e.expression);
		if (e.kind === 'CallOrIndex') return this.place(e.target);
		const b = this.bound.binding(e);
		switch (b?.kind) {
			case 'variable':
			case 'implicit':
			case 'param':
			case 'result':
				return b.symbol;
			case 'udtField':
				return b.field;
			case 'procedure':
				return b.group.reader?.result ?? null;
			case 'dynamic':
				// An undeclared name that is assigned may be a member of the host, with any value.
				if (b.fallback && this.facts.basicLocals.has(b.fallback)) return undefined;
				return this.facts.usesFallback(b.fallback) ? b.fallback : undefined;
			case 'member': {
				const field = this.field(e);
				if (field) return field;
				if (b.objectType.kind !== 'object' || !b.objectType.classModule) return undefined;
				const m = this.bound.module(b.objectType.classModule)?.members.get(b.name.toLowerCase());
				if (!m) return undefined;
				if ('reader' in m) return m.reader?.result ?? null;
				return 'kind' in m && m.kind === 'variable' ? m : undefined;
			}
			case 'libraryFunction':
			case 'hostGlobal':
			case 'documentObject':
			case 'class':
			case 'me':
				return undefined;
			default:
				return null;
		}
	}

	private mark(place: Place | null | undefined, value: boolean, items: boolean): void {
		if (!place) return;
		if (value) this.values.add(place);
		if (items) this.items.add(place);
	}

	/** Parameters given their values from outside the calls the project shows. */
	private open(p: BoundProcedure): void {
		for (const q of p.params) this.mark(q, true, true);
	}

	/** A value stored into a variable, or into an element of the array it holds. */
	private store(target: Expression, value: boolean, items: boolean): void {
		const element = target.kind === 'CallOrIndex' || target.kind === 'DictionaryAccess';
		this.mark(this.place(target), !element && value, items || (element && value));
	}

	/** A store by name can reach the public field of any class: `Set o.Held = x`. */
	private lateStore(target: Expression, value: boolean, items: boolean): void {
		const element = target.kind === 'CallOrIndex';
		const member = element ? target.target : target;
		if (member.kind !== 'MemberAccess') return;
		for (const m of this.bound.modules) {
			const property = m.perInstance && m.groups.get(member.member.name.toLowerCase());
			if (!property) continue;
			for (const setter of [property.let, property.set])
				this.mark(setter?.params.at(-1), value, items);
		}
		this.fields(member.member.name, !element && value, items || (element && value));
	}

	/** `o = v` gives the value to the default Property Let of the object `o` holds. */
	private defaultStore(target: Expression, value: boolean, items: boolean): void {
		const t = this.typeOf(target);
		if (!(value || items) || !(t.kind === 'object' || t.kind === 'variant')) return;
		const known = t.kind === 'object' && t.classModule;
		if (t.kind === 'variant' && this.place(target)) return;
		for (const m of this.bound.modules)
			if (m.perInstance && (!known || mayHold(this.bound.module(known), m)))
				this.mark(markedMember(m, 'defaultMember')?.group.let?.params.at(-1), value, items);
	}

	/** Marks the public fields called `name`, or every one. */
	private fields(name: string | undefined, value: boolean, items: boolean): void {
		if (!value && !items) return;
		for (const m of this.bound.modules) {
			if (!m.perInstance) continue;
			const found = name === undefined ? m.members.values() : [m.members.get(name.toLowerCase())];
			for (const f of found)
				if (f && 'kind' in f && f.kind === 'variable') this.mark(f, value, items);
		}
	}

	private procedure(p: BoundProcedure): void {
		this.implementation(p);
		const visit = (e: Expression): void => {
			if (e.kind === 'CallOrIndex') this.site(e, e.args);
			forEachChild(e, visit as never);
		};
		forEachStatement(p.declaration.body, (s) => {
			this.statement(s, p.module);
			forEachChild(s, visit as never);
		});
	}

	private statement(s: Statement, module: BoundModule): void {
		switch (s.kind) {
			case 'Assignment': {
				const b =
					s.target.kind === 'Name' || s.target.kind === 'MemberAccess'
						? this.bound.binding(s.target)
						: undefined;
				const keeps =
					s.assignment === 'Set' ||
					basicAssignment(module, s, b, this.bound.invocation(s.target)) !== undefined;
				const value = keeps && this.mayBeObject(s.value);
				const items = this.mayHoldObjects(s.value) || (!keeps && this.mayBeObject(s.value));
				this.store(s.target, value, items);
				const inv = this.bound.invocation(s.target);
				const group =
					b?.kind === 'procedure'
						? b.group
						: inv?.kind === 'call'
							? inv.group
							: this.throughInterface(s.target);
				const object = this.mayBeObject(s.value);
				for (const setter of [group?.let, group?.set])
					this.mark(setter?.params.at(-1), object, items);
				if (!group && !keeps) this.defaultStore(s.target, object, items);
				if (!group && !this.place(s.target)) {
					this.mark(KEPT, object, items);
					this.lateStore(s.target, object, items);
				}
				return;
			}
			case 'ForEach': {
				const t = this.typeOf(s.collection);
				const kept = isCollection(t);
				const object = !kept && this.mayBeObject(s.collection);
				const items = kept ? this.values.has(KEPT) : this.mayHoldObjects(s.collection);
				this.store(s.element, object || items, object || (kept ? this.items.has(KEPT) : items));
				return;
			}
			case 'Call':
				return this.site(s, s.args);
			case 'RaiseEvent': {
				// A handler can leave any value in a parameter it writes.
				const event = this.facts.eventOf(module, s.name.name);
				for (const i of (event && this.facts.eventRefs.get(event)) ?? []) {
					const value = s.args[i]?.value;
					if (value) this.back(value);
				}
				return;
			}
			default:
				return;
		}
	}

	/** The arguments of a call reach the parameters, and a ByRef parameter's writes come back. */
	private site(node: Expression | Statement, args: readonly Argument[]): void {
		const inv = this.bound.invocation(node);
		if (inv?.kind === 'call') {
			for (const callee of [inv.group.reader, inv.group.let, inv.group.set]) {
				if (!callee) continue;
				inv.site.params.forEach((arg, i) => {
					const param = callee.params[i];
					const e = arg?.expression;
					if (!param || !e) return;
					this.mark(param, this.mayBeObject(e), this.mayHoldObjects(e));
					if (arg.passing === 'ref') this.store(e, this.values.has(param), this.items.has(param));
				});
				const last = callee.params.at(-1);
				if (!last?.paramArray) continue;
				for (const e of inv.site.rest) {
					if (!e) continue;
					this.mark(last, false, this.anyObject(e));
					if (this.items.has(last)) this.back(e);
				}
			}
			return;
		}
		if (inv?.kind === 'library' && inv.entry.name !== 'CallByName') return;
		if (inv?.kind === 'index' || inv?.kind === 'declare') return;
		const iface = 'target' in node ? this.throughInterface(node.target as Expression) : undefined;
		for (const a of args) {
			if (!a.value) continue;
			const object = this.mayBeObject(a.value);
			const items = this.mayHoldObjects(a.value);
			this.mark(KEPT, object, items);
			for (const proc of [iface?.reader, iface?.let, iface?.set])
				for (const param of proc?.params ?? []) this.mark(param, object, items);
			// `CallByName o, "Held", vbSet, x`
			if (inv?.kind === 'library') this.fields(undefined, object, items);
			const place = this.facts.late.refs.get(a);
			if (place) this.back(place);
		}
	}

	private back(e: Expression): void {
		if (this.facts.late.argumentPlace(e)) this.store(e, true, true);
	}

	/** The interface's own member that `i.Name` or `i.Name(...)` calls. */
	private throughInterface(target: Expression): PropertyGroup | undefined {
		const member = target.kind === 'CallOrIndex' ? target.target : target;
		return member.kind === 'MemberAccess' ? this.facts.interfaceGroup(member) : undefined;
	}

	/** A member that implements an interface shares its parameters and its result with it. */
	private implementation(p: BoundProcedure): void {
		const iface = implementedBy(p.module, p.name);
		const group = iface?.groups.get(p.name.slice(iface.name.length + 1).toLowerCase());
		if (!group) return;
		const declared =
			p.kind === 'PropertySet' ? group.set : p.kind === 'PropertyLet' ? group.let : group.reader;
		if (!declared) return;
		const link = (a: Place | null | undefined, b: Place | null | undefined): void => {
			if (!a || !b) return;
			this.mark(a, this.values.has(b), this.items.has(b));
			this.mark(b, this.values.has(a), this.items.has(a));
		};
		p.params.forEach((q, i) => link(q, declared.params[i]));
		link(p.result, declared.result);
	}
}
