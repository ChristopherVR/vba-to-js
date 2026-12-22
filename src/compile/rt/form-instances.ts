// The objects of form modules (`kind: 'form'`): a class whose lifecycle events are UserForm_*,
// with a default instance named like the module, `Load` and `Unload`. The language side works
// without a host; what a form looks like (Show, Hide, Caption, its controls) belongs to the object
// `createUserForm` gives for each instance, whose members and events the instance takes on.
import {
	tempRef,
	VbaRuntimeError,
	vInt,
	type MaybePromise,
	type Ref,
	type VbaObject,
} from 'vba-interpreter/runtime';
import type { ClassInstance } from './classes';
import type { RunEntry } from './entry';
import type { EventCalls } from './event-calls';
import type { HostOptions } from './host-options';
import type { LoadedForms } from './loaded-forms';
import { andThen, finished } from './settle';

type State = 'loading' | 'loaded' | 'closing' | 'unloaded';

export const cannotUnload = (): VbaRuntimeError =>
	new VbaRuntimeError(365, 'Unable to unload within this context');

/** Runs QueryClose with its writable Cancel; true when the form may close. */
export function queryClose(
	run: (args: readonly Ref[]) => MaybePromise<unknown>,
): MaybePromise<boolean> {
	const cancel = tempRef(vInt(0));
	const mode = tempRef(vInt(1)); // vbFormCode
	return andThen(run([cancel, mode]), () => {
		const answer = cancel.get();
		return answer.vt === 2 && answer.v === 0;
	});
}

export class FormInstances {
	private readonly states = new WeakMap<ClassInstance, State>();
	/** Forms listening to their host object, disconnected by `End` and Reset. */
	private readonly connections = new Set<() => void>();
	/** Lets go of a default instance (the registry's). */
	dropDefault: (form: ClassInstance) => void = () => undefined;

	constructor(
		private readonly host: HostOptions,
		private readonly events: EventCalls,
		private readonly entry: RunEntry,
		/** The global `UserForms`. */
		readonly loaded: LoadedForms,
	) {}

	private setState(form: ClassInstance, state: State): void {
		this.states.set(form, state);
		this.loaded.mark(form, state !== 'unloaded');
	}

	reset(): void {
		this.loaded.clear();
		for (const off of [...this.connections]) off();
	}

	/** Gives a new instance its host object and runs UserForm_Initialize. */
	initialize(form: ClassInstance): MaybePromise<void> {
		// The last reference going takes the form out of `UserForms` without an Unload.
		form.onTerminated = () => this.loaded.mark(form, false);
		this.setState(form, 'loading');
		const create = this.host.createUserForm;
		return finished(
			() =>
				andThen(create?.(form.cls.options.name, form), (object) => {
					if (object) this.adopt(form, object);
					return this.event(form, 'initialize');
				}),
			(ok) => this.setState(form, ok ? 'loaded' : 'unloaded'),
		);
	}

	private adopt(form: ClassInstance, object: VbaObject): void {
		form.base = object;
		if (!object.connect) return;
		const { handlers } = form.cls;
		const fire = this.events.fire(
			(event) => handlers.get(event) ?? handlers.get(`userform_${event}`),
			form,
			(work, halted) => this.entry.enterModal(() => form.awaited > 0, work, halted),
		);
		const disconnect = object.connect({ fire: (_source, event, args) => fire(event, args) });
		const off = (): void => {
			disconnect();
			this.connections.delete(off);
		};
		this.connections.add(off);
		form.onTerminated = () => {
			off();
			this.loaded.mark(form, false);
		};
	}

	/** `Load form`: evaluating it made the instance; one that was unloaded initializes again. */
	load(form: ClassInstance): MaybePromise<void> {
		if (this.states.get(form) !== 'unloaded') return undefined;
		this.setState(form, 'loading');
		return finished(
			() => this.event(form, 'initialize'),
			(ok) => this.setState(form, ok ? 'loaded' : 'unloaded'),
		);
	}

	/**
	 * `Unload form`: QueryClose may cancel; then the host closes it, and a default instance is let
	 * go, so UserForm_Terminate runs once nothing else holds the form.
	 */
	unload(form: ClassInstance): MaybePromise<void> {
		const state = this.states.get(form);
		if (state === 'unloaded') return undefined;
		if (state !== 'loaded') throw cannotUnload();
		this.setState(form, 'closing');
		const { unloadUserForm } = this.host;
		let closed = false;
		const close = (accepted: boolean): MaybePromise<void> => {
			if (!accepted) return undefined;
			const visible =
				form.base && unloadUserForm ? unloadUserForm(form.cls.options.name, form.base) : false;
			return andThen(visible, (shown) => {
				closed = true;
				return shown ? this.event(form, 'deactivate') : undefined;
			});
		};
		return finished(
			() =>
				andThen(
					queryClose((args) => this.event(form, 'queryclose', args)),
					close,
				),
			() => {
				this.setState(form, closed ? 'unloaded' : 'loaded');
				if (closed) this.dropDefault(form);
			},
		);
	}

	private event(form: ClassInstance, name: string, args: readonly Ref[] = []): MaybePromise<void> {
		const h = form.cls.handlers.get(`userform_${name}`);
		return h ? andThen(this.events.run(h, form, args), () => undefined) : undefined;
	}
}
