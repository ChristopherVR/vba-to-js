// What generated code registers while the program body runs: procedures (for `run`, events and
// late-bound calls), classes, document module instances and the module-state initialiser. The
// loader reads it back to build the `CompiledProgram`.
import { normalizeDocumentObjects } from 'vba-interpreter/exec';
import {
	EMPTY,
	escape,
	letDefault,
	letInto,
	letPlaceOf,
	release,
	retain,
	vArr,
	VbaRuntimeError,
	type MaybePromise,
	type Value,
	type VbaArray,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import { decodeSig, type ProcSig } from '../abi/signature';
import { isRef, type Adapter, type LateArg, type LateProc, type NativeProc } from './adapt';
import { ofClass, setv } from './class-values';
import type { HostFacts } from './objects';
import { readWithArgs, storeWithArgs } from './held-args';
import { isP } from './promise';
import { ClassInstance, CompiledClass, type ClassMember } from './classes';
import type { RunEntry } from './entry';
import type { Handler } from './event-calls';
import type { EventSlot } from './events';
import type { FormInstances } from './form-instances';
import type { Lifetimes } from './lifetime';
import type { Storage } from './storage';

export type MemberKind = keyof ClassMember;

/** A member's Empty result once a Let has finished. */
const done = (r: MaybePromise<void>): MaybePromise<Value> => (isP(r) ? r.then(() => EMPTY) : EMPTY);

export interface RegisteredProc {
	readonly module: string;
	readonly name: string;
	readonly kind: MemberKind;
	readonly sig: ProcSig;
	readonly late: LateProc;
	/** The instance a document module procedure runs on. */
	readonly self: ClassInstance | undefined;
}

/** Keeps a Sub that may handle an event of its form or document. */
function handles(
	cls: CompiledClass,
	name: string,
	kind: MemberKind,
	proc: LateProc,
	sig: ProcSig,
): void {
	if (kind !== 'call' || sig.returns) return;
	cls.handlers.set(name.toLowerCase(), { name, params: sig.params.length, proc });
}

export class ProgramRegistry {
	readonly procs: RegisteredProc[] = [];
	readonly classes = new Map<string, CompiledClass>();
	readonly documents = new Map<string, ClassInstance>();
	private initializer: (() => void) | undefined;

	/** The host objects of document modules, by lower-cased module name. */
	private readonly hosts: ReadonlyMap<string, VbaObject>;

	constructor(
		private readonly adapter: Adapter,
		documentObjects: Readonly<Record<string, VbaObject>>,
		private readonly life: Lifetimes,
		/** How a host's call into an instance gets a run. */
		private readonly entry: RunEntry,
		private readonly assignArray: Storage['assignArr'],
		private readonly forms: FormInstances,
		private readonly host: HostFacts,
	) {
		forms.dropDefault = (form) => this.dropDefault(form);
		forms.loaded.create = (name) => {
			const cls = this.classes.get(name.toLowerCase());
			return cls?.options.form ? entry.enter<Value>(() => cls.create(), EMPTY) : null;
		};
		// Own entries only, keyed case-insensitively: a module named `constructor` or `Sheet1` finds
		// its host object (or none), never one inherited from Object.prototype.
		this.hosts = normalizeDocumentObjects(documentObjects);
	}

	/** A procedure of a standard module (or of a document module, with its instance). */
	readonly defProc = (
		module: string,
		name: string,
		kind: MemberKind,
		fn: NativeProc,
		sig: string,
		self?: ClassInstance,
	): void => {
		const decoded = decodeSig(sig);
		const late = this.adapter.lateBound(fn, decoded, self !== undefined);
		this.procs.push({ module, name, kind, sig: decoded, late, self });
		if (!self) return;
		self.cls.add(name, kind, late, [], true, 0, decoded.params.length === 0);
		handles(self.cls, name, kind, late, decoded);
	};

	/** A class module (or the class behind a document module). */
	readonly defClass = (
		name: string,
		init: (self: ClassInstance) => void,
		defaultMember: string | null,
		newEnum: string | null,
		implementsList: readonly string[],
		form = false,
		broken?: () => never,
	): CompiledClass => {
		const cls = new CompiledClass({
			name,
			init,
			...(defaultMember ? { defaultMember } : {}),
			...(newEnum ? { newEnum } : {}),
			implementsList,
			life: this.life,
			host: this.host,
			...(broken ? { broken } : {}),
			entry: this.entry,
			...(form ? { form: this.forms } : {}),
		});
		this.classes.set(name.toLowerCase(), cls);
		return cls;
	};

	/** A member of a class module; `params` are the parameter names for named arguments. */
	readonly defMember = (
		cls: CompiledClass,
		name: string,
		kind: MemberKind,
		fn: NativeProc,
		sig: string,
		params: readonly string[],
		isPublic: boolean,
	): void => {
		const decoded = decodeSig(sig);
		const late = this.adapter.lateBound(fn, decoded, true);
		const { form } = cls.options;
		const key = name.toLowerCase();
		if (form) handles(cls, name, kind, late, decoded);
		else if (kind === 'call' && key === 'class_initialize') cls.initialize = late;
		if (kind === 'call' && key === (form ? 'userform_terminate' : 'class_terminate'))
			cls.terminator = late;
		const required = decoded.params.filter((p) => !p.optional && !p.paramArray).length;
		const names = params.filter((_, i) => !decoded.params[i]?.paramArray);
		cls.add(
			name,
			kind,
			late,
			names,
			isPublic,
			required,
			decoded.params.length === 0,
			cls.options.broken,
		);
	};

	/**
	 * A public variable of a class module, reachable as `obj.Name` through the object protocol:
	 * `repr` is how the instance field holds it (`raw` JS primitive of `vt`, a `value`, or an
	 * `array`).
	 */
	readonly defField = (
		cls: CompiledClass,
		name: string,
		key: string,
		repr: 'raw' | 'value' | 'array',
		vt: number,
		create: (() => MaybePromise<Value>) | null,
		/** A WithEvents variable: the field of its event slot, and its handlers. */
		slot?: string | null,
		handlers?: (() => ReadonlyMap<string, Handler>) | null,
		/** The class an object stored in it has to be of. */
		className?: string,
	): void => {
		const a = this.adapter;
		const checked = className === undefined ? setv : ofClass(className);
		// How the field takes a Let: an array field is assigned whole, like a typed one.
		const kind = repr === 'value' ? letPlaceOf(vt) : 'typed';
		const fieldOf = (self: unknown): Record<string, unknown> => (self as ClassInstance).f;
		const stored = (self: unknown): Value => {
			const x = fieldOf(self)[key];
			if (repr === 'raw') return a.box(vt, x);
			return repr === 'array' ? vArr(x as VbaArray) : (x as Value);
		};
		/** The field; an `As New` field still Nothing is created first and kept. */
		const read = (self: unknown): MaybePromise<Value> => {
			const v = stored(self);
			if (!create || v.vt !== 9 || v.v !== null) return v;
			const keep = (o: Value): Value => {
				const f = fieldOf(self);
				f[key] = this.life.sw(o, f[key] as Value);
				return o;
			};
			const made = create();
			return isP(made) ? made.then(keep) : keep(made);
		};
		const write = (self: unknown, v: Value): void => {
			const f = fieldOf(self);
			if (repr === 'raw') f[key] = a.unbox(vt, v);
			else if (repr === 'array') {
				f[key] = this.assignArray(vt, v, f[key] as VbaArray);
			} else f[key] = this.life.on ? this.life.sw(a.store(vt, v), f[key] as Value) : a.store(vt, v);
		};
		const valueOf = (x: LateArg | undefined): Value =>
			x === undefined ? EMPTY : isRef(x) ? x.get() : x;
		const item = (v: Value, args: readonly LateArg[]): MaybePromise<Value> => {
			// `obj.Items(1)`: an element of an array field, or the default member of an object field.
			return args.length === 0 ? v : readWithArgs(v, args, this.host);
		};
		const withArgs = (self: unknown, kind: 'let' | 'set', args: readonly LateArg[]) => {
			const store = (v: Value) =>
				storeWithArgs(v, kind, args.slice(0, -1), valueOf(args.at(-1)), this.host);
			const held = read(self);
			return done(isP(held) ? held.then(store) : store(held));
		};
		cls.add(
			name,
			'get',
			(args, self) => {
				const field = read(self);
				return isP(field) ? field.then((v) => item(v, args)) : item(field, args);
			},
			[],
			true,
		);
		cls.add(
			name,
			'let',
			(args, self) => {
				const value = valueOf(args[args.length - 1]);
				if (args.length > 1) return withArgs(self, 'let', args);
				// The field takes the value as a variable would, except that an object field passes
				// the value's default member read once on to its own object's default member (Office
				// calls the field's Let with that value).
				if (kind !== 'object')
					return done(
						letInto({ get: () => stored(self), set: (x) => write(self, x) }, kind, value),
					);
				const toObject = (x: Value): MaybePromise<Value> => {
					const target = read(self);
					return done(
						isP(target)
							? target.then((t) => letDefault(t, x, this.host.lets.port))
							: letDefault(target, x, this.host.lets.port),
					);
				};
				const once = this.host.lets.lv(value);
				return isP(once) ? once.then(toObject) : toObject(once);
			},
			[],
			true,
		);
		cls.add(
			name,
			'set',
			(args, self) => {
				const value = valueOf(args[args.length - 1]);
				if (value.vt !== 9) throw new VbaRuntimeError(424);
				if (args.length > 1) return withArgs(self, 'set', args);
				write(self, checked(value));
				if (slot && handlers) (fieldOf(self)[slot] as EventSlot).bind(value, handlers(), self);
				return EMPTY;
			},
			[],
			true,
		);
	};

	/** `New Class`. */
	readonly newObj = (cls: CompiledClass): MaybePromise<VObj> => cls.create();

	private readonly predeclared = new Map<CompiledClass, VObj>();

	/** The default instance of a `VB_PredeclaredId` class, created on first use. */
	readonly pre = (cls: CompiledClass): MaybePromise<VObj> => {
		const known = this.predeclared.get(cls);
		if (known) return known;
		// Known before its initializer runs, which may name it.
		const made = (o: VObj): void => {
			// Unload lets a form's default instance go; a class's lives as long as the program.
			if (cls.options.form) retain(o);
			else escape(o);
			this.predeclared.set(cls, o);
		};
		const failed = (e: unknown): never => {
			this.predeclared.delete(cls);
			throw e;
		};
		try {
			const r = cls.create(made);
			return isP(r) ? r.catch(failed) : r;
		} catch (e) {
			return failed(e);
		}
	};

	/** Lets a form's default instance go; the next use of the form's name makes a new one. */
	private dropDefault(form: ClassInstance): void {
		const known = this.predeclared.get(form.cls);
		if (known?.v !== form) return;
		this.predeclared.delete(form.cls);
		release(known);
	}

	/** The single instance of a document module, extending its host object. */
	readonly defDoc = (name: string, cls: CompiledClass): ClassInstance => {
		// Without a host object the module's own procedures still run; anything else it reaches
		// for on the host answers error 438 from the instance's fallback.
		const inst = new ClassInstance(cls, this.hosts.get(name.toLowerCase()));
		cls.options.init(inst);
		this.documents.set(name.toLowerCase(), inst);
		return inst;
	};

	/** The function that (re)initialises every module variable (program start and `End`). */
	readonly defInit = (fn: () => void): void => {
		this.initializer = fn;
		fn();
	};

	/** Resets module state, as VBA's `End` does. */
	reset(): void {
		this.predeclared.clear();
		this.initializer?.();
		for (const doc of this.documents.values()) doc.cls.options.init(doc);
	}
}
