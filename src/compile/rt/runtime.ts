// The runtime services behind the facade generated code receives as `$` (`facade.ts`): each a
// small class with one job (conversions, operators, storage, errors, files, the run slot, the
// registry of procedures and classes), over one session of `vba-interpreter/runtime`. These and
// the facade are the only place generated code meets the runtime, so a runtime API change lands
// here.
import {
	createSession,
	type MaybePromise,
	type SessionOptions,
	type VbaObject,
	type VbaSession,
} from 'vba-interpreter/runtime';
import {
	type CancelSources,
	type VbaExecLimits,
	type VbaProgramDiagnostic,
} from 'vba-interpreter/exec';
import { Adapter } from './adapt';
import { Conversions } from './convert';
import { DebugOutput } from './debug';
import { CallEntry } from './entry';
import { ErrorFlow } from './errors';
import { FileStatements } from './files';
import { GlobalScope } from './globals';
import { Lifetimes } from './lifetime';
import { RunSlot } from './guard';
import { adoptPlatform } from './platform';
import { ObjectAccess } from './objects';
import { Operators } from './ops';
import { ProgramRegistry } from './registry';
import { Storage } from './storage';

export interface RuntimeOptions {
	readonly session?: SessionOptions;
	readonly limits: VbaExecLimits;
	readonly globals?: Readonly<Record<string, VbaObject>>;
	readonly globalObject?: VbaObject;
	readonly documentObjects?: Readonly<Record<string, VbaObject>>;
	/** How runs are cancelled from outside, and when a long computation yields. */
	readonly cancel?: CancelSources;
	/** Count object references for Class_Terminate (some class declares one). */
	readonly lifetimes?: boolean;
	/** The clock the time limit is read against (default `Date.now`; tests pass a fake one). */
	readonly now?: () => number;
}

/** The services behind the facade; the loader keeps them to drive runs. */
export class RuntimeServices {
	readonly session: VbaSession;
	readonly conv: Conversions;
	readonly ops: Operators;
	readonly objects = new ObjectAccess();
	readonly storage: Storage;
	readonly errors: ErrorFlow;
	readonly debug: DebugOutput;
	readonly guard: RunSlot;
	readonly adapter: Adapter;
	readonly registry: ProgramRegistry;
	readonly globals: GlobalScope;
	readonly life: Lifetimes;
	readonly files: FileStatements;
	/** How a host's call into a program object gets a run (the loader attaches its scheduler). */
	readonly entry = new CallEntry();
	/** The first compile error of each module that has one, by lower-cased module name. */
	readonly compileErrors = new Map<string, VbaProgramDiagnostic>();

	constructor(readonly options: RuntimeOptions) {
		this.guard = new RunSlot(options.limits, options.cancel ?? {}, options.now);
		// The run slot is the work meter: big operations charge the run in progress, and long ones
		// (a RegExp search, file work) poll its time limit and cancel sources.
		const platform = adoptPlatform(options.session?.platform);
		this.session = createSession({
			...options.session,
			...(platform ? { platform } : {}),
			limits: options.limits,
			meter: this.guard,
		});
		const env = this.session;
		this.conv = new Conversions(env);
		this.ops = new Operators(env);
		this.life = new Lifetimes(options.lifetimes ?? false, this.guard, this.session.err);
		this.storage = new Storage(this.conv, env, this.life.on);
		this.errors = new ErrorFlow(this.session.err);
		this.debug = new DebugOutput(this.session);
		this.adapter = new Adapter(this.conv);
		this.registry = new ProgramRegistry(
			this.adapter,
			options.documentObjects ?? {},
			this.life,
			this.entry,
			this.storage.assignArr,
		);
		this.globals = new GlobalScope(options.globals ?? {}, options.globalObject);
		this.files = new FileStatements(this.session);
	}

	/**
	 * `End` and the VBE's Reset: module state goes back to its start and every open file is
	 * closed (written back first, which may wait on the platform).
	 */
	reset(): MaybePromise<void> {
		this.registry.reset();
		return this.session.files.reset();
	}
}
