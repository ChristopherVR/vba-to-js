// UserForms in translated code. A form module is a class that extends `VbForm`: its lifecycle
// events are UserForm_*, it has a default instance named like the module, and `Load` and `Unload`
// work on it. What a form looks like belongs to the object `configureHelpers({ createUserForm })`
// gives for each instance: a member the module does not declare (`Show`, `Caption`, a control) is
// that object's, and the events it raises run the module's handlers.
import { VbaRuntimeError, noMember } from 'vba-interpreter/runtime';
import { DISPATCH_PREFIX } from '../bridge/names';
import { drop, hold } from './counted';
import { duringEvents, formObjects, handleEvent, isForm, openForms } from './form-registry';
import { outgoing } from './boundary';
import { heldObject, hostReference } from './lifetime';
import { dispatchName, find, findHandler, read } from './lookup';
import { formHost, session } from './session';
import { vbLetDefault } from './stores';
import { runNow, runSteps, type Steps } from './steps';
import { ref } from './types';
import { nativeVariant, toValue, type Variant } from './values';

type State = 'loading' | 'loaded' | 'closing' | 'unloaded';
type FormClass = new () => object;

const states = new WeakMap<object, State>();
function setState(form: object, state: State): void {
	states.set(form, state);
	if (state === 'unloaded') openForms.delete(form);
	else if (!openForms.has(form)) openForms.set(form, session());
}

/** The names of forms whose constructor has not finished declaring the module's variables. */
const names = new WeakMap<object, string>();

/** The default instances of the active session. */
const defaults = new WeakMap<object, Map<FormClass, object>>();
/** Default instances counted as held by their name: from when their fields are declared. */
const kept = new WeakSet<object>();
/** The class whose default instance is being made: known before its Initialize names it. */
let making: FormClass | undefined;

function defaultsOf(): Map<FormClass, object> {
	const key = session();
	let known = defaults.get(key);
	if (!known) defaults.set(key, (known = new Map()));
	return known;
}

/** A member of the form's host object, or error 438 when nothing has it. */
function hostMember(form: object, name: string, access: 'get' | 'set'): [object, string] {
	const object = formObjects.get(form);
	const key = object ? find(object, [name], access) : undefined;
	return object && key !== undefined ? [object, key] : noMember(name);
}

/** What JavaScript itself asks of any object, which is no VBA member. */
const PROBED = new Set(['then', 'toJSON']);

/** The control a member of the form's object gives, for a store of a value that is no object. */
function controlOf(form: object, name: string, value: unknown): object | undefined {
	const object = formObjects.get(form);
	const key = object ? find(object, [name], 'get') : undefined;
	if (!object || key === undefined || toValue(value).vt === 9) return undefined;
	const current = read(object, key);
	return current && toValue(current).vt === 9 ? (current as object) : undefined;
}

/** What the host object receives, which counts no references. */
const given = (object: object, value: Variant): Variant =>
	hostReference(object, outgoing(object, toValue(value), nativeVariant(value)));

const members: ProxyHandler<VbForm> = {
	get(form, name, receiver) {
		if (typeof name === 'symbol' || name in form || PROBED.has(name))
			return Reflect.get(form, name, receiver);
		const [object, key] = hostMember(receiver, name, 'get');
		const value = read(object, key);
		return typeof value === 'function'
			? (...args: Variant[]) =>
					duringEvents(() =>
						Reflect.apply(
							value,
							object,
							args.map((arg) => given(object, arg)),
						),
					)
			: value;
	},
	set(form, name, value, receiver) {
		// A class field is the module's variable, declared before the form loads.
		if (typeof name === 'symbol' || name in form || !states.has(receiver))
			return Reflect.set(form, name, value, receiver);
		// `Name = "x"` stores through the control's default member; `Set` gives an object.
		const control = controlOf(receiver, name, value);
		if (control) {
			vbLetDefault(control, value);
			return true;
		}
		const [object, key] = hostMember(receiver, name, 'set');
		if (!Reflect.set(object, key, given(object, value))) throw new VbaRuntimeError(451);
		return true;
	},
};

/** The base class of a translated form module. */
export class VbForm {
	/** A member the module does not declare: the host object's. */
	[member: string]: any;

	constructor(name: string) {
		const form = new Proxy<VbForm>(this, members);
		names.set(form, name);
		formObjects.set(form, null);
		if (making === new.target) {
			making = undefined;
			defaultsOf().set(new.target as FormClass, form);
		}
		return form;
	}
}

/** A new form, which its constructor loads unless its Initialize may wait. */
export const makeForm = (ctor: FormClass): object => new ctor();

/** Makes the default instance of a form module, known by its name before it is initialized. */
export function makeDefault(ctor: FormClass): object {
	const outer = making;
	making = ctor;
	try {
		return new ctor();
	} catch (error) {
		forgetDefault(ctor);
		throw error;
	} finally {
		making = outer;
	}
}

/** The default instance of a form module, created on first use and again after Unload. */
export function defaultForm<T extends object>(ctor: new () => T): T {
	const form = knownDefault(ctor) ?? makeDefault(ctor);
	// `Dialog.Finish` may unload the form: it lives until the statement that names it ends.
	return heldObject(form) as T;
}

export const knownDefault = (ctor: FormClass): object | undefined => defaultsOf().get(ctor);

/** A default instance whose Initialize failed: the next use makes another; this one never ends. */
export const forgetDefault = (ctor: FormClass): boolean => defaultsOf().delete(ctor);

function dropDefault(ctor: FormClass, form?: object): void {
	const known = knownDefault(ctor);
	if (!known || (form && known !== form)) return;
	defaultsOf().delete(ctor);
	if (kept.delete(known)) drop(known);
}

/** Runs a handler of the form with its writable ByRef parameters; answers their final values. */
function* handling(form: object, handler: string, args: readonly unknown[]): Steps<unknown[]> {
	const refs = dispatchName(form, `${DISPATCH_PREFIX}ref:${handler.toLowerCase()}`)?.split(',');
	const cells = args.map((value) => ref(value));
	const passed = cells.map((cell, i) => (refs?.includes(String(i)) ? cell : cell.value));
	const method = read(form, handler);
	if (typeof method === 'function') yield Reflect.apply(method, form, passed);
	return cells.map((cell) => cell.value);
}

function* lifecycle(form: object, event: string, args: readonly unknown[] = []): Steps<unknown[]> {
	const handler = findHandler(form, `UserForm_${event}`);
	return handler === undefined ? [...args] : yield* handling(form, handler, args);
}

/** An event the host object raised: `OK_Click` as it is, `Click` as UserForm_Click. */
function fire(form: object, event: string, args: readonly unknown[]) {
	const handler = findHandler(form, event) ?? findHandler(form, `UserForm_${event}`);
	return handler === undefined
		? [...args]
		: handleEvent(() => runSteps(handling(form, handler, args)));
}

function formOf(value: unknown): object {
	const v = toValue(value);
	if (v.vt !== 9) throw new VbaRuntimeError(424);
	if (v.v === null) throw new VbaRuntimeError(91);
	if (!isForm(value as object)) throw new VbaRuntimeError(445);
	return value as object;
}

export function* loading(value: unknown): Steps<void> {
	const form = formOf(value);
	const state = states.get(form);
	if (state !== undefined && state !== 'unloaded') return;
	setState(form, 'loading');
	let loaded = false;
	try {
		if (state === undefined) {
			if (knownDefault(form.constructor as FormClass) === form) {
				kept.add(form);
				hold(form);
			}
			const object = yield formHost().createUserForm?.(
				names.get(form) as string,
				(event, ...args) =>
					// A Promise only when the handler waits, which a synchronous translation has none of.
					fire(form, event, args) as unknown[],
			);
			if (object) formObjects.set(form, object as object);
		}
		yield* lifecycle(form, 'Initialize');
		loaded = true;
	} finally {
		setState(form, loaded ? 'loaded' : 'unloaded');
	}
}

export function* unloading(value: unknown): Steps<void> {
	const form = formOf(value);
	const state = states.get(form);
	if (state === 'unloaded') return;
	if (state !== 'loaded') throw new VbaRuntimeError(365, 'Unable to unload within this context');
	setState(form, 'closing');
	let closed = false;
	try {
		// Cancel, and vbFormCode as CloseMode.
		if ((yield* lifecycle(form, 'QueryClose', [0, 1]))[0] !== 0) return;
		const object = formObjects.get(form);
		const shown = object
			? yield formHost().unloadUserForm?.(names.get(form) as string, object)
			: false;
		closed = true;
		if (shown) yield* lifecycle(form, 'Deactivate');
	} finally {
		setState(form, closed ? 'unloaded' : 'loaded');
		if (closed) dropDefault(form.constructor as FormClass, form);
	}
}

/** `Load form`: runs UserForm_Initialize unless the form is loaded already. */
export const Load = (form: unknown): void => runNow(loading(form));

/**
 * `Unload form`: UserForm_QueryClose may cancel; then the host closes the form, and a default
 * instance is let go, so UserForm_Terminate runs once nothing else holds it.
 */
export const Unload = (form: unknown): void => runNow(unloading(form));
