// Class modules and document modules at run time. A compiled class is a `CompiledClass` holding a
// member table (lower-cased names, never plain-object lookups, so `constructor` or `__proto__`
// are just unknown members); each instance is a `ClassInstance` implementing the host object
// protocol, so host code, CallByName and late-bound generated code all reach it the same way.
// A document module is a single instance whose unknown members fall through to its host object.
// With lifetimes on, a class instance counts its references and runs Class_Terminate when the
// last one goes (lifetime.ts); a document module's instance never terminates.
import { splitInterfaceMember } from '../abi/interface-member';
import { isTrappable } from 'vba-interpreter/exec';
import {
	counted,
	EMPTY,
	EventHub,
	MISSING,
	placeArguments,
	VbaRuntimeError,
	type EventSink,
	type MaybePromise,
	type NamedArgs,
	type Value,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import type { LateArg, LateNamed, LateProc } from './adapt';
import { LATE_TARGET, type LateTarget } from './late-target';
import { readWithArgs, storeWithArgs } from './held-args';
import { withValues } from './host-arguments';
import { invokeHost, type HostFacts } from './objects';
import type { RunEntry } from './entry';
import type { Handler } from './event-calls';
import type { FormInstances } from './form-instances';
import { releaseFields, variantFields, type Lifetimes, type Terminable } from './lifetime';
import { isP } from './promise';

/** Each accessor has its own signature. The final Let or Set parameter is the
 * assignment value, never a named index. */
interface Accessor {
	readonly proc: LateProc;
	readonly names: readonly string[];
	readonly required: number;
	/** A procedure without parameters. */
	readonly bare: boolean;
	/** What the member is, when it is no Function: that decides the error of a call. */
	readonly is?: 'sub' | 'field';
	/** The class does not compile (`ClassOptions.broken`). */
	readonly broken?: () => never;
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
	/** The interfaces among them whose members late-bound calls reach by their own names. */
	readonly handed?: readonly string[];
	/** Reference counting, when some class of the program has a Class_Terminate. */
	readonly life?: Lifetimes;
	/** How a host's call into an instance gets a run (joins the run in progress, or a callback). */
	readonly entry?: RunEntry;
	/** Raises the compile error of the class, before a call of a member counts or converts its arguments. */
	readonly broken?: () => never;
	/** What calls to a host need to know. */
	readonly host: HostFacts;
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
	/** The fields that are Variants, known once an instance was made. */
	private variants: ReadonlySet<string> | undefined;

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
		broken?: () => never,
		is?: 'sub' | 'field',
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
			...(broken ? { broken } : {}),
			...(is ? { is } : {}),
		};
		table.set(key, m);
	}

	/** A member by name; `Interface.Member` reaches that interface's implementation. */
	lookup(name: string): ClassMember | undefined {
		const { iface, member } = splitInterfaceMember(
			name === '' ? (this.options.defaultMember ?? '') : name,
		);
		const key = (member === '' ? (this.options.defaultMember ?? '') : member).toLowerCase();
		if (key === '') return undefined;
		if (iface === null || iface.toLowerCase() === this.options.name.toLowerCase()) {
			return this.members.get(key) ?? this.implemented(key);
		}
		const implemented = (this.options.implementsList ?? []).some(
			(i) => i.toLowerCase() === iface.toLowerCase(),
		);
		return implemented ? this.interfaceMembers.get(`${iface.toLowerCase()}_${key}`) : undefined;
	}

	/**
	 * `Area` of an object whose class only has `IShape_Area`, in a program that hands an IShape over
	 * as an Object: it still answers to the members of the interface.
	 */
	private implemented(key: string): ClassMember | undefined {
		if (this.interfaceMembers.has(key)) return undefined;
		for (const iface of this.options.handed ?? []) {
			const m = this.interfaceMembers.get(`${iface.toLowerCase()}_${key}`);
			if (m) return m;
		}
		return undefined;
	}

	/** Whether the accessor `kind` of a public property is declared, but not public. */
	hides(name: string, kind: keyof ClassMember): boolean {
		const key = (name === '' ? (this.options.defaultMember ?? '') : name).toLowerCase();
		return this.interfaceMembers.get(key)?.[kind] !== undefined;
	}

	/** Empties the variables of a terminated instance. */
	clear(inst: ClassInstance): void {
		releaseFields(inst.f, this.variants ?? new Set());
	}

	/** `New Class`: fields, then Class_Initialize. `made` sees the instance before that runs. */
	create(made?: (o: VObj) => void): MaybePromise<VObj> {
		const life = this.options.life;
		life?.making();
		const inst = new ClassInstance(this, undefined);
		if (life?.on) {
			counted(inst);
			life.queue(inst);
		}
		this.options.init(inst);
		if (life?.on) this.variants ??= variantFields(inst.f);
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
		if (!m)
			return this.awaiting(
				invokeHost(this.fallback(), kind, name, args, named, this.cls.options.host),
			);
		const method = kind === 'get' ? (m.get ?? m.call) : m.call;
		if (!method) {
			(m.get ?? m.let ?? m.set)?.broken?.();
			throw new VbaRuntimeError(this.refusal(name, m));
		}
		if (method.bare && args.length > 0) {
			method.broken?.();
			// The arguments are read before the call fails, which makes the object of one As New.
			const refuse = (number: number) =>
				withValues(args, named, (): Value => {
					throw new VbaRuntimeError(number);
				});
			if (kind === 'call') return refuse(method.is === 'field' ? 438 : 450);
			if (method.is === 'sub') return refuse(451);
			// `obj.Items(1)` where Items takes no arguments: they are for the object it returns.
			const facts = this.cls.options.host;
			const index = (v: Value) => {
				if (v.vt !== 9) return refuse(451);
				if (v.v === null) return refuse(438);
				return readWithArgs(v, args, facts);
			};
			const r = method.proc([], this);
			return isP(r) ? r.then(index) : index(r);
		}
		const slots = named?.size
			? placeArguments<LateArg>(args, named, method.names, MISSING, method.required)
			: args;
		method.broken?.();
		return method.proc(slots, this);
	}

	/** The error of a member that cannot be read, or that a statement calls and is no procedure. */
	private refusal(name: string, m: ClassMember): number {
		return (m.get ? m.get.is === 'field' : this.cls.hides(name, 'get')) ? 438 : 450;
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
			return withValues(args, named, (given, names) => {
				if (kind === 'let') return this.awaiting(host.let(name, given, value, names));
				if (value.vt !== 9) throw new VbaRuntimeError(this.host ? 424 : 438);
				return this.awaiting(host.set(name, given, value, names));
			});
		}
		if (kind === 'set' && value.vt !== 9) throw new VbaRuntimeError(424);
		const setter = m[kind];
		if (!setter) {
			// A Sub or a Function, which nothing is assigned to, does not run.
			if (name && m.call) throw new VbaRuntimeError(450);
			if (this.cls.hides(name, kind)) throw new VbaRuntimeError(438);
			const getter = m.get;
			// `obj.Items(1) = x` where only a Get without arguments exists.
			if (getter?.bare && args.length > 0) {
				const store = (v: Value) => {
					if (v.vt !== 9) throw new VbaRuntimeError(451);
					return storeWithArgs(v, kind, args, value, this.cls.options.host);
				};
				const r = getter.proc([], this);
				return isP(r) ? r.then(store) : store(r);
			}
			throw new VbaRuntimeError(kind === 'set' && (m.get || (name && m.let)) ? 450 : 451);
		}
		const slots = placeArguments<LateArg>(args, named, setter.names, MISSING, setter.required);
		// An index too many or of the wrong type is an error of the store, one too few is not.
		if (slots.length < setter.names.length) setter.broken?.();
		while (slots.length < setter.names.length) slots.push(MISSING);
		slots.push(value);
		return done(setter.proc(slots, this));
	}

	/** Whether `obj.name(args) = value` was already tried on what the member returns. */
	storesResult(name: string): boolean {
		const m = this.cls.lookup(name);
		return !!m?.get?.bare && !m.let;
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
		if (this.refs === 0 || --this.refs > 0 || this.escaped || this.terminated) return;
		this.cls.options.life?.queue(this);
	}

	/** Whether something holds it. */
	get shared(): boolean {
		return this.refs > 0;
	}

	/** Now held where references are not counted: never terminated. */
	escape(): void {
		this.escaped = true;
	}

	/** Runs Class_Terminate if no counted reference is left, then releases what its fields hold. */
	terminate(left: () => void): MaybePromise<void> {
		if (this.terminated || this.escaped || this.refs > 0) return undefined;
		this.terminated = true;
		this.cls.options.life?.unmade();
		const done = (): undefined => {
			this.cls.clear(this);
			this.onTerminated?.();
			return undefined;
		};
		const t = this.cls.terminator;
		if (!t) return done();
		// An error that leaves Class_Terminate ends the object all the same, with what it holds.
		const failed = (e: unknown): never => {
			left();
			if (isTrappable(e)) done();
			throw e;
		};
		let r: MaybePromise<Value>;
		try {
			r = t([], this);
		} catch (e) {
			return failed(e);
		}
		return isP(r) ? r.then(done, failed) : done();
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
