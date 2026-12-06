// What generated code registers while the program body runs: procedures (for `run`, events and
// late-bound calls), classes, document module instances and the module-state initialiser. The
// loader reads it back to build the `CompiledProgram`.
import {
	type MaybePromise,
	type VbaObject,
	type VObj,
} from 'vba-interpreter/runtime';
import { decodeSig, type ProcSig } from '../abi/signature';
import type { Adapter, LateProc, NativeProc } from './adapt';
import { ClassInstance, CompiledClass, type ClassMember } from './classes';

export type MemberKind = keyof Omit<ClassMember, 'params'>;

export interface RegisteredProc {
	readonly module: string;
	readonly name: string;
	readonly kind: MemberKind;
	readonly sig: ProcSig;
	readonly late: LateProc;
	/** The instance a document module procedure runs on. */
	readonly self: ClassInstance | undefined;
}

export class ProgramRegistry {
	readonly procs: RegisteredProc[] = [];
	readonly classes = new Map<string, CompiledClass>();
	readonly documents = new Map<string, ClassInstance>();
	private initializer: (() => void) | undefined;

	constructor(
		private readonly adapter: Adapter,
		private readonly documentObjects: Readonly<Record<string, VbaObject>>,
	) {}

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
		if (self) self.cls.add(name, kind, late, [], true);
	};

	/** A class module (or the class behind a document module). */
	readonly defClass = (
		name: string,
		init: (self: ClassInstance) => void,
		defaultMember: string | null,
		newEnum: string | null,
		implementsList: readonly string[],
	): CompiledClass => {
		const cls = new CompiledClass({
			name,
			init,
			...(defaultMember ? { defaultMember } : {}),
			...(newEnum ? { newEnum } : {}),
			implementsList,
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
		const late = this.adapter.lateBound(fn, decodeSig(sig), true);
		if (name.toLowerCase() === 'class_initialize' && kind === 'call') {
			cls.initialize = late;
		}
		cls.add(name, kind, late, params, isPublic);
	};

	/** `New Class`. */
	readonly newObj = (cls: CompiledClass): MaybePromise<VObj> => cls.create();

	/** The single instance of a document module, extending its host object. */
	readonly defDoc = (name: string, cls: CompiledClass): ClassInstance => {
		// Without a host object the module's own procedures still run; anything else it reaches
		// for on the host answers error 438 from the instance's fallback.
		const inst = new ClassInstance(cls, this.documentObjects[name]);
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
		this.initializer?.();
		for (const doc of this.documents.values()) doc.cls.options.init(doc);
	}
}
