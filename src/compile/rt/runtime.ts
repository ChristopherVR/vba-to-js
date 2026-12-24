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
import { Addresses } from './addresses';
import { Adapter } from './adapt';
import { putObject } from './class-values';
import { Conversions } from './convert';
import { Declares } from './declares';
import { DataStructs } from './data-structs';
import { DebugOutput } from './debug';
import type { DebugHooks } from './debug-hooks';
import { EventCalls } from './event-calls';
import type { EventSlot } from './events';
import { LoadedForms } from './loaded-forms';
import { FormInstances } from './form-instances';
import { HostEvents } from './host-events';
import type { HostOptions } from './host-options';
import { UserForms } from './user-forms';
import { CallEntry } from './entry';
import { ErrorFlow } from './errors';
import { FileStatements } from './files';
import { GlobalScope } from './globals';
import { Lifetimes } from './lifetime';
import { objectLimit, RunSlot } from './guard';
import { adoptPlatform } from './platform';
import { Lets } from './let';
import { ObjectAccess } from './objects';
import { Operators } from './ops';
import { ProgramRegistry } from './registry';
import { Storage } from './storage';

export interface RuntimeOptions extends HostOptions {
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
	readonly objects: ObjectAccess;
	readonly lets: Lets;
	readonly storage: Storage;
	readonly errors: ErrorFlow;
	readonly debug: DebugOutput;
	readonly guard: RunSlot;
	readonly adapter: Adapter;
	readonly registry: ProgramRegistry;
	readonly globals: GlobalScope;
	readonly life: Lifetimes;
	readonly files: FileStatements;
	readonly addresses: Addresses;
	readonly declares: Declares;
	readonly structs: DataStructs;
	readonly events: EventCalls;
	readonly forms: UserForms;
	readonly hostEvents: HostEvents;
	private readonly instances: FormInstances;
	/** The debugger, when the program was compiled with one (set before the program loads). */
	debugger: DebugHooks | null = null;
	/** Connected WithEvents variables, disconnected by `End` and Reset. */
	readonly connections = new Set<EventSlot>();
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
			continueDebugLines: true,
			meter: this.guard,
		});
		const env = this.session;
		this.guard.maxObjects = objectLimit(options.maxObjects);
		this.structs = new DataStructs(options.dataStructs, options.maxDataStructs);
		this.guard.onBegin = () => this.structs.begin();
		this.conv = new Conversions(env);
		this.ops = new Operators(env);
		this.life = new Lifetimes(options.lifetimes ?? false, this.guard, this.session.err);
		this.guard.pins.counting = this.life.on;
		const { awaits } = this.guard;
		this.lets = new Lets(awaits);
		const host = { counting: this.life.on, awaits, lets: this.lets };
		this.objects = new ObjectAccess(host);
		this.storage = new Storage(this.conv, env, this.life.on);
		this.errors = new ErrorFlow(this.session.err, () => this.life.trapped());
		this.debug = new DebugOutput(this.session, () => this.debugger?.assertion());
		this.events = new EventCalls(this.errors);
		const forms = new FormInstances(
			options,
			this.events,
			this.entry,
			new LoadedForms(this.session),
		);
		this.instances = forms;
		this.forms = new UserForms(options, this.events, forms);
		this.adapter = new Adapter(
			this.conv,
			env,
			putObject,
			options.lifetimes ? this.life.tmpO : undefined,
			this.guard.pins,
			awaits,
		);
		this.registry = new ProgramRegistry(
			this.adapter,
			options.documentObjects ?? {},
			this.life,
			this.entry,
			this.storage.assignArr,
			forms,
			host,
		);
		this.hostEvents = new HostEvents(
			options.takeHostEvents,
			options.limits,
			this.guard,
			this.events,
			this.registry.documents,
		);
		this.globals = new GlobalScope(
			{ UserForms: forms.loaded, ...options.globals },
			options.globalObject,
			host,
		);
		this.files = new FileStatements(this.session);
		this.addresses = new Addresses(this.session);
		this.declares = new Declares(this.session, awaits);
	}

	/**
	 * `End` and the VBE's Reset: module state goes back to its start and every open file is
	 * closed (written back first, which may wait on the platform).
	 */
	reset(): MaybePromise<void> {
		for (const slot of [...this.connections]) slot.unbind();
		this.instances.reset();
		this.registry.reset();
		this.forms.reset();
		return this.session.files.reset();
	}
}
