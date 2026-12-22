// Class modules and document modules at run time. A compiled class is a `CompiledClass` holding a
// member table (lower-cased names, never plain-object lookups, so `constructor` or `__proto__`
// are just unknown members); each instance is a `ClassInstance` implementing the host object
// protocol, so host code, CallByName and late-bound generated code all reach it the same way.
// A document module is a single instance whose unknown members fall through to its host object.
// With lifetimes on, a class instance counts its references and runs Class_Terminate when the
// last one goes (lifetime.ts); a document module's instance never terminates.
import { splitInterfaceMember } from '../abi/interface-member';
import {
	counted,
	EMPTY,
	EventHub,
	MISSING,
	placeArguments,
	VbaRuntimeError,
	type EventSink,
	type MaybePromise,
	type ClassFacts,
	type NamedArgs,
	typeIs,
	type Value,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import { LATE_TARGET, type LateArg, type LateNamed, type LateProc, type LateTarget } from './adapt';
import { hostValue, invokeHost, readWithArgs, storeWithArgs } from './objects';
import type { RunEntry } from './entry';
import type { Handler } from './event-calls';
import type { FormInstances } from './form-instances';
import { releaseFields, type Lifetimes, type Terminable } from './lifetime';
import { isP } from './promise';

/** Each accessor has its own signature. The final Let or Set parameter is the
 * assignment value, never a named index. */
interface Accessor {
	readonly proc: LateProc;
	readonly names: readonly string[];
	readonly required: number;
	/** A procedure without parameters. */
	readonly bare: boolean;
}

export type ClassMember = Partial<Record<'get' | 'let' | 'set' | 'call', Accessor>>;

export interface ClassOptions {
	readonly name: string;
	/** Fills a new instance's fields (module-level variables of the class). */
	readonly init: (self: ClassInstance) => void;
	/** The member `VB_UserMemId = 0` names, if any. */
	readonly defaultMember?: string;
	/** The member `VB_UserMemId = -4` names (For Each support), if any. */
	readonly newEnum?: string;
	/** Interfaces the class `Implements`, for `IFace_Member` fallback. */
	readonly implementsList?: readonly string[];
	/** Reference counting, when some class of the program has a Class_Terminate. */
	readonly life?: Lifetimes;
	/** How a host's call into an instance gets a run (joins the run in progress, or a callback). */
	readonly entry?: RunEntry;
	/** A form module: its lifecycle events are UserForm_*. */
	readonly form?: FormInstances;
}

export class CompiledClass {
	readonly members = new Map<string, ClassMember>();
	/** Private procedures reachable only as `Interface_Member` implementations. */
	readonly interfaceMembers = new Map<string, ClassMember>();
	/** The Subs of a form or document module, public or not, by lower-case name: event handlers. */
	readonly handlers = new Map<string, Handler>();
	/** `Class_Initialize`, if declared (may be asynchronous). */
	initialize: LateProc | undefined;
	/** `Class_Terminate`, if declared (may be asynchronous). */
	terminator: LateProc | undefined;

	constructor(readonly options: ClassOptions) {}

	/** Adds a member accessor; `kind` is the procedure kind it implements. */
	add(
		name: string,
		kind: keyof ClassMember,
		proc: LateProc,
		params: readonly string[],
		isPublic: boolean,
		required = 0,
		bare = false,
	): void {
		const table = isPublic ? this.members : this.interfaceMembers;
		const key = name.toLowerCase();
		const m = table.get(key) ?? {};
		const setter = kind === 'let' || kind === 'set';
		m[kind] = {
			proc,
			names: setter ? params.slice(0, -1) : params,
			required: setter ? Math.max(0, required - 1) : required,
			bare,
		};
		table.set(key, m);
	}

	/** A member by name; `Interface.Member` reaches that interface's implementation. */
	lookup(name: string): ClassMember | undefined {
		const { iface, member } = splitInterfaceMember(name);
		const key = (member === '' ? (this.options.defaultMember ?? '') : member).toLowerCase();
		if (key === '') return undefined;
		if (iface === null || iface.toLowerCase() === this.options.name.toLowerCase()) {
			return this.members.get(key);
		}
		const implemented = (this.options.implementsList ?? []).some(
			(i) => i.toLowerCase() === iface.toLowerCase(),
		);
		return implemented ? this.interfaceMembers.get(`${iface.toLowerCase()}_${key}`) : undefined;
	}

	/** `New Class`: fields, then Class_Initialize. `made` sees the instance before that runs. */
	create(made?: (o: VObj) => void): MaybePromise<VObj> {
		const inst = new ClassInstance(this, undefined);
		const life = this.options.life;
		if (life?.on) {
			counted(inst);
			life.queue(inst);
		}
		this.options.init(inst);
		const obj: VObj = { vt: 9, v: inst };
		made?.(obj);
		const init = this.initialize;
		const r = this.options.form?.initialize(inst) ?? init?.([], inst);
		return isP(r) ? r.then(() => obj) : obj;
	}
}

export class ClassInstance implements VbaObject, LateTarget, Terminable {
	readonly [LATE_TARGET] = true as const;
	/** Fields by mangled name; a null prototype, so no inherited keys exist. */
	readonly f: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
	readonly events = new EventHub();
	/** The instance as an object Value (`Me`). */
	readonly value: VObj = { vt: 9, v: this };
	private refs = 0;
	private escaped = false;
	private terminated = false;
	/** What the host gave a form instance: the members and events it takes on. */
	base: VbaObject | null = null;
	/** Calls into `base` the program waits on (a modal Show). */
	awaited = 0;
	onTerminated: (() => void) | null = null;

	constructor(
		readonly cls: CompiledClass,
		/** The host object a document module extends. */
		readonly host: VbaObject | undefined,
	) {}

	typeName(): string {
		return this.host ? this.host.typeName() : this.cls.options.name;
	}

	get(name: string, args: readonly Value[], named?: NamedArgs): MaybePromise<Value> {
		return this.external(() => this.invoke('get', name, args, named), EMPTY);
	}

	/**
	 * Reads or calls a member with late-bound arguments: compiled callers pass `Ref`s for variable
	 * arguments, so a ByRef parameter writes back to the caller's variable as in VBA.
	 */
	invoke(
		kind: 'get' | 'call',
		name: string,
		args: readonly LateArg[],
		named?: LateNamed,
	): MaybePromise<Value> {
		const m = this.cls.lookup(name);
		if (!m) return this.awaiting(invokeHost(this.fallback(), kind, name, args, named));
		const method = kind === 'get' ? (m.get ?? m.call) : (m.call ?? m.get);
		if (!method) throw new VbaRuntimeError(kind === 'get' && (m.let || m.set) ? 394 : 438);
		if (method.bare && args.length > 0) {
			// `obj.Items(1)` where Items takes no arguments: index what it returns.
			const r = method.proc([], this);
			return isP(r) ? r.then((v) => readWithArgs(v, args)) : readWithArgs(r, args);
		}
		const slots = named?.size
			? placeArguments<LateArg>(args, named, method.names, MISSING, method.required)
			: args;
		return method.proc(slots, this);
	}

	let(name: string, args: readonly Value[], value: Value): MaybePromise<void> {
		return this.external(() => this.storeMember('let', name, args, value), undefined);
	}

	set(name: string, args: readonly Value[], value: VObj): MaybePromise<void> {
		return this.external(() => this.storeMember('set', name, args, value), undefined);
	}

	storeMember(
		kind: 'let' | 'set',
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
	): MaybePromise<void> {
		const m = this.cls.lookup(name);
		if (!m) {
			const host = this.fallback();
			const given = args.map(hostValue);
			const names = named && new Map(Array.from(named, ([k, a]) => [k, hostValue(a)]));
			if (kind === 'let') return this.awaiting(host.let(name, given, value, names));
			if (value.vt !== 9) throw new VbaRuntimeError(424);
			return this.awaiting(host.set(name, given, value, names));
		}
		const setter = m[kind];
		if (!setter) {
			const getter = m.get;
			// `obj.Items(1) = x` where only a Get without arguments exists.
			if (getter?.bare && args.length > 0) {
				const store = (v: Value) => {
					if (v.vt !== 9) throw new VbaRuntimeError(451);
					return storeWithArgs(v, kind, args, value);
				};
				const r = getter.proc([], this);
				return isP(r) ? r.then(store) : store(r);
			}
			if (kind === 'let') throw new VbaRuntimeError(m.get ? 451 : 438);
			if (!name && m.get) throw new VbaRuntimeError(451);
			throw new VbaRuntimeError(m.get || m.let ? 450 : 438);
		}
		const slots = placeArguments<LateArg>(args, named, setter.names, MISSING, setter.required);
		while (slots.length < setter.names.length) slots.push(MISSING);
		slots.push(value);
		return done(setter.proc(slots, this));
	}

	call(name: string, args: readonly Value[], named?: NamedArgs): MaybePromise<Value> {
		return this.external(() => this.invoke('call', name, args, named), EMPTY);
	}

	enumerate(): Iterable<Value> | AsyncIterable<Value> {
		const name = this.cls.options.newEnum;
		if (!name) {
			if (this.host?.enumerate) return this.host.enumerate();
			throw new VbaRuntimeError(438);
		}
		const r = this.get(name, []);
		if (isP(r)) return asyncEnum(r);
		return enumOf(r);
	}

	connect(sink: EventSink): () => void {
		return this.events.connect(sink);
	}

	/** A document module's instance is its host object (`Me Is ThisWorkbook`). */
	identity(): unknown {
		return this.host?.identity?.() ?? this.host ?? this;
	}

	retain(): void {
		this.refs++;
	}

	release(): void {
		if (--this.refs > 0 || this.escaped || this.terminated) return;
		this.cls.options.life?.queue(this);
	}

	/** Now held where references are not counted: never terminated. */
	escape(): void {
		this.escaped = true;
	}

	/** Runs Class_Terminate if no counted reference is left, then releases what its fields hold. */
	terminate(): MaybePromise<void> {
		if (this.terminated || this.escaped || this.refs > 0) return undefined;
		this.terminated = true;
		const done = (): undefined => {
			releaseFields(this.f);
			this.onTerminated?.();
			return undefined;
		};
		const t = this.cls.terminator;
		if (!t) return done();
		const r = t([], this);
		return isP(r) ? r.then(done) : done();
	}

	/**
	 * A call through the host object protocol: inside the run in progress when it computes (a
	 * runtime operation, the host calling back), else a callback with a run of its own.
	 */
	private external<T>(work: () => MaybePromise<T>, halted: T): MaybePromise<T> {
		const entry = this.cls.options.entry;
		return entry ? entry.enter(work, halted) : work();
	}

	private awaiting<T>(r: MaybePromise<T>): MaybePromise<T> {
		if (!this.base || !isP(r)) return r;
		this.awaited++;
		return r.finally(() => this.awaited--);
	}

	private fallback(): VbaObject {
		const host = this.host ?? this.base;
		if (host) return host;
		throw new VbaRuntimeError(438);
	}
}

const done = (r: MaybePromise<Value>): MaybePromise<void> =>
	isP(r) ? r.then(() => undefined) : undefined;

function enumOf(v: Value): Iterable<Value> | AsyncIterable<Value> {
	if (v.vt !== 9 || v.v === null || !v.v.enumerate) throw new VbaRuntimeError(438);
	return v.v.enumerate();
}

async function* asyncEnum(p: Promise<Value>): AsyncIterable<Value> {
	const source = enumOf(await p);
	for await (const item of source) yield item;
}

/** The compiled class instance an object value holds (424 for a non-object, 91 for Nothing). */
export function instanceOf(v: Value): ClassInstance {
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (v.v === null) throw new VbaRuntimeError(91);
	if (!(v.v instanceof ClassInstance)) throw new VbaRuntimeError(430);
	return v.v;
}

/** What `TypeOf` needs to know of a compiled class instance (null for a host object). */
export function classFacts(o: VbaObject): ClassFacts | null {
	if (!(o instanceof ClassInstance)) return null;
	const opts = o.cls.options;
	const list = opts.implementsList ?? [];
	return { name: opts.name, implements: opts.form ? [...list, 'UserForm'] : list };
}

/**
 * The object a Set stores. A place declared as a class of the project (`className`) takes its
 * instances and those of a class that implements it, and a Collection takes a Collection; anything
 * else is error 13.
 */
export function setv(v: Value, className?: string): Value {
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (className === undefined || v.v === null || typeIs(v, className, classFacts)) return v;
	// Office names a RegExp object after its interface (IRegExp2).
	if (/^(vbscript_regexp_55\.)?regexp$/i.test(className) && /^iregexp2?$/i.test(v.v.typeName()))
		return v;
	throw new VbaRuntimeError(13);
}
