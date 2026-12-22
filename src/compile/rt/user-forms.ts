// Document modules the host marked as UserForms that load on first use (`lazyUserForms`). Naming
// the form, reading one of its public variables and calling a procedure of its module all run
// UserForm_Initialize first, once until `Unload`, `End` or a reset. Generated code asks at each
// of those places (`$.uf`), and only in programs that have such a form.
import {
	VbaRuntimeError,
	type MaybePromise,
	type Value,
	type VbaObject,
} from 'vba-interpreter/runtime';
import { ClassInstance } from './classes';
import type { EventCalls } from './event-calls';
import { cannotUnload, queryClose, type FormInstances } from './form-instances';
import type { HostOptions } from './host-options';
import { objectOf } from './objects';
import { andThen, finished } from './settle';

interface Form {
	readonly doc: ClassInstance;
	readonly host: VbaObject;
	/** Drops the module's variables and gives them their initial values again. */
	readonly clear: () => void;
	state: 'idle' | 'loading' | 'loaded' | 'closing';
	/** `initialize` is about to run the handler itself. */
	starting: boolean;
}

const INITIALIZE = 'userform_initialize';

export class UserForms {
	private readonly forms = new Map<ClassInstance, Form>();
	private readonly aliases = new Map<VbaObject, Form | null>();

	constructor(
		private readonly host: HostOptions,
		private readonly events: EventCalls,
		private readonly instances: FormInstances,
	) {}

	reset(): void {
		for (const form of this.forms.values()) form.state = 'idle';
	}

	/** A selected form of the program, registered by generated code. */
	readonly lazyForm = (doc: ClassInstance, clear: () => void): void => {
		const { host } = doc;
		if (!host) return;
		const form: Form = { doc, host, clear, state: 'idle', starting: false };
		this.forms.set(doc, form);
		// A global may expose this same form under a second name; never guess when several documents
		// share a host object.
		this.aliases.set(host, this.aliases.has(host) ? null : form);
	};

	/** Before the form `doc` is used. */
	readonly use = (doc: ClassInstance): MaybePromise<void> => {
		const form = this.forms.get(doc);
		return form && this.eligible(form) ? this.initialize(form) : undefined;
	};

	/** A host global, which may be a form under another name. */
	readonly useAlias = (v: Value): MaybePromise<Value> => {
		const form = v.vt === 9 && v.v ? this.aliases.get(v.v) : null;
		return form ? andThen(this.use(form.doc), () => v) : v;
	};

	/**
	 * On entry of the form's own UserForm_Initialize: true when it must not run again. An explicit
	 * call is a first use too, and initializing runs the handler.
	 */
	readonly skipInitialize = (doc: ClassInstance): MaybePromise<boolean> => {
		const form = this.forms.get(doc);
		if (!form || !this.eligible(form)) return false;
		if (form.starting) return (form.starting = false);
		return andThen(this.initialize(form), () => true);
	};

	readonly load = (subject: Value): MaybePromise<void> => this.statement(false, subject);
	readonly unload = (subject: Value): MaybePromise<void> => this.statement(true, subject);

	/** Load and Unload reach only forms: never an arbitrary member of an object. */
	private statement(unload: boolean, subject: Value): MaybePromise<void> {
		const object = objectOf(subject);
		if (object instanceof ClassInstance && object.cls.options.form)
			return unload ? this.instances.unload(object) : this.instances.load(object);
		const form =
			object instanceof ClassInstance ? this.forms.get(object) : this.aliases.get(object);
		if (!form || !this.eligible(form)) throw new VbaRuntimeError(445);
		const loaded = this.initialize(form);
		return unload ? andThen(loaded, () => this.close(form)) : loaded;
	}

	private eligible(form: Form): boolean {
		return form.state !== 'idle' || form.host.typeName().toLowerCase() === 'userform';
	}

	private initialize(form: Form): MaybePromise<void> {
		if (form.state !== 'idle') return undefined;
		// Marked first, so Me, self-references and cycles between forms can use the instance while its
		// initializer is still on the stack.
		form.state = 'loading';
		const h = form.doc.cls.handlers.get(INITIALIZE);
		return finished(
			() => {
				if (!h) return undefined;
				form.starting = true;
				return andThen(this.events.run(h, form.doc, []), () => undefined);
			},
			(ok) => {
				form.starting = false;
				form.state = ok ? 'loaded' : 'idle';
			},
		);
	}

	private close(form: Form): MaybePromise<void> {
		const { unloadUserForm } = this.host;
		if (!unloadUserForm) throw new VbaRuntimeError(445);
		if (form.state !== 'loaded') throw cannotUnload();
		form.state = 'closing';
		const { doc } = form;
		const { name } = doc.cls.options;
		const query = doc.cls.handlers.get('userform_queryclose');
		let closed = false;
		return finished(
			() =>
				andThen(
					query ? queryClose((args) => this.events.run(query, doc, args)) : true,
					(accepted): MaybePromise<void> => {
						if (!accepted) return undefined;
						return andThen(unloadUserForm(name, form.host), (visible) => {
							closed = true;
							const h = visible ? doc.cls.handlers.get('userform_deactivate') : undefined;
							return h ? andThen(this.events.run(h, doc, []), () => undefined) : undefined;
						});
					},
				),
			() => {
				form.state = closed ? 'idle' : 'loaded';
				if (closed) form.clear();
			},
		);
	}
}
