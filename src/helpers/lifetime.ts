// When Class_Terminate runs in translated code: an object goes at the end of the statement that
// dropped its last reference. Only projects that declare one call these. A procedure says which
// variables it holds (`beginObjects`), looks at them after each statement (`syncObjects`) and
// gives them up when it leaves (`finishObjects`); module variables are looked at with them
// (`moduleObjects`). Cells and fields count for themselves (`counted.ts`). The order is the
// compiled program's (`src/compile/rt/lifetime.ts`).
import {
	TerminationQueue,
	collectTerminations,
	escape,
	toVbaError,
	VT,
	VbaAbort,
	VbaRuntimeError,
} from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { copyArray } from './arrays';
import { drop, hold, isCell, peek } from './counted';
import { read, terminatorOf } from './lookup';
import { atCaller, isHolding, ObjectFrame, Variables, type Slots } from './object-frame';
import { activity, due, goneWithCalls, owners } from './references';
import { runtimeObject } from './runtime-object';
import { session } from './session';
import { runLater, runNow, type Steps } from './steps';
import { trappedError } from './trapped';
import type { Located, Ref } from './types';
import { fromValue, toValue, unwrapOptionalValue, type Variant } from './values';

const modules: Variables[] = [];

const frames: ObjectFrame[] = [];

/** The `{ value }` cells JavaScript passed to the outermost procedure, which it reads afterwards. */
let given: readonly Ref<unknown>[] = [];

/** Nothing counts what a cell of JavaScript's holds. */
function escapeGiven(): void {
	for (const cell of given) escapeReference(cell.value);
}

/** Runs the Class_Terminate of what is due; a Promise when one of them waits. */
function collect(depth: number, since: number): undefined | Promise<void> {
	const s = session();
	return collectTerminations(due, depth, since, s.err, (o) => o.terminate(), undefined, s);
}

/**
 * Starts a procedure that can hold objects: `slots` reads its result, its ByVal parameters and its
 * variables, `me` is the instance a method runs on, which stays alive until the method ends, and
 * `cells` are the ByRef parameters that JavaScript can call the procedure with. A `basic` one leaves
 * what it drops to its caller's statement.
 */
export function beginObjects(
	slots: Slots = () => [],
	me: object | null = null,
	cells: readonly (Ref<any> | undefined)[] = [],
	basic = false,
): void {
	if (frames.length >= session().limits.maxCallDepth) throw new VbaRuntimeError(28);
	activity.depth++;
	if (!frames.length) given = cells.filter((c) => c !== undefined && !isCell(c)) as Ref<unknown>[];
	const frame = new ObjectFrame(slots, me, basic);
	frames.at(-1)?.handOver(frame);
	frames.push(frame);
}

/** `place`, a parameter or the result of the procedure in progress, for another one to write. */
export function slotRef<T>(place: Ref<T>): Ref<T> {
	const variables = frames.at(-1)?.variables;
	return {
		...(place as Located<T>),
		get value() {
			return place.value;
		},
		set value(next: T) {
			place.value = next;
			variables?.update();
		},
	};
}

/** The module's variables (and its procedures' Static ones) that can hold objects. */
export function moduleObjects(slots: Slots): void {
	modules.push(new Variables(slots));
}

/** `End` runs no Class_Terminate, then or later. */
export function endLifetimes(): void {
	activity.run++;
}

/** An object kept where references are not counted, which never terminates. */
export function escapeReference<T>(value: T): T {
	// An Empty given to an Optional parameter is marked, so that it does not take the default.
	escape(toValue(unwrapOptionalValue(value as Variant)));
	return value;
}

/** What JavaScript code receives; a Collection, a Dictionary and a translated class count it. */
export function hostReference<T>(target: unknown, value: T): T {
	const counts =
		typeof target === 'object' &&
		target !== null &&
		(owners.has(target) || runtimeObject(target) !== undefined);
	return counts ? value : escapeReference(value);
}

function look(): void {
	escapeGiven();
	for (const module of modules) module.update();
	frames.at(-1)?.variables.update();
}

function endStatement(locals: unknown[] = []): undefined | Promise<void> {
	const frame = frames.at(-1);
	if (!frame) return undefined;
	// Code translated before `beginObjects` took the variables passes them each time.
	if (locals.length) frame.variables.slots = () => locals;
	// What a call was lent goes when it returns, before the statement stores what it gave.
	frame.giveBack();
	look();
	frame.replaced(goneWithCalls());
	const { failing } = activity;
	activity.failing = false;
	if (!due.size) return undefined;
	// What a failed statement drops terminates before its error reaches Err.
	const restore = failing ? session().err.save() : undefined;
	const collected = collect(activity.depth, frame.since);
	if (collected) return collected.then(restore);
	restore?.();
	return undefined;
}

/** Ends a statement: what it dropped terminates. */
export function syncObjects(...locals: unknown[]): void {
	void endStatement(locals);
}

/** `syncObjects` in a project whose Class_Terminate waits. */
export async function syncObjectsAsync(): Promise<void> {
	await endStatement();
}

/**
 * Ends the test of an `If`, a loop or a `Case`: what evaluating it dropped terminates before the
 * statements it chooses run.
 */
export function tested<T>(value: T): T {
	void endStatement();
	return value;
}

/** `tested` in a project whose Class_Terminate waits. */
export async function testedAsync<T>(value: T): Promise<T> {
	await endStatement();
	return value;
}

/**
 * An object made for an argument lives until the calling statement ends. The one made for a
 * `variant` parameter, a ByVal Variant, ends after those of the others.
 */
export function heldObject<T>(value: T, variant = false): T {
	const frame = frames.at(-1);
	frame?.borrow(value);
	if (!variant || !frame) return value;
	frame.madeForVariant(value);
	// The statement holds an array as it does an object: the parameter is a copy.
	return isHolding(value) ? copyArray(value) : value;
}

/**
 * `Take(heldOperand(list), Next())`: what a statement has evaluated lives until it ends, whatever
 * the rest of it drops. A `variant` parameter, a ByVal Variant, then holds it by itself.
 */
export function heldOperand<T>(value: T, variant = false): T {
	const frame = frames.at(-1);
	frame?.keep(value);
	if (variant) frame?.forVariant(value);
	return value;
}

/**
 * Holds what a With block or a For Each works on until the block ends (`withSubject(slot)`). A jump
 * or an error out of the block keeps it until the block starts again or the procedure leaves, and
 * so does a loop that `keeps` what no variable holds.
 */
export function withSubject(slot: number): void;
export function withSubject<T>(slot: number, subject: T, keeps?: boolean): T;
export function withSubject(slot: number, subject?: unknown, keeps = false): unknown {
	const { subjects, kept } = frames.at(-1)!;
	// A loop that is over keeps its group, which then goes before the variables.
	if (arguments.length === 1 && kept.has(slot)) return void kept.set(slot, true);
	if (keeps) kept.set(slot, false);
	const old = subjects.get(slot);
	hold(subject);
	subjects.set(slot, subject);
	drop(old);
	return subject;
}

/** A For Each that cannot start holds nothing of what it was to walk (`withSubject`). */
export const dropLoop = (subject: unknown): void => frames.at(-1)?.dropLoop(subject);

/**
 * An error leaving a procedure: its objects terminate before a caller's handler runs, and so do
 * the temporaries it was given for its ByRef parameters, `refs`.
 */
export function failObjects(thrown: unknown, ...refs: readonly unknown[]): unknown {
	const error = trappedError(thrown);
	const frame = frames.at(-1);
	if (frame) {
		frame.failed = true;
		frame.failure = error;
		frame.refs = refs;
	}
	return error;
}

/** What JavaScript receives from the outermost procedure never terminates. */
function escapeResult(result: unknown): void {
	if (typeof result === 'object' && result !== null) escapeReference(result);
}

/** Leaving a procedure, for both kinds of translation. */
function* leaving(result: unknown): Steps<void> {
	const frame = frames.at(-1)!;
	const outermost = frames.length === 1;
	const aborted = frame.failed && toVbaError(frame.failure) instanceof VbaAbort;
	try {
		escapeGiven();
		for (const module of modules) module.update();
		if (outermost) escapeResult(result);
		// The result goes to the caller's statement.
		const gives = !frame.basic && !frame.failed;
		if (gives) hold(result);
		frame.leave();
		if (gives) atCaller(() => drop(result));
		// What the failed procedure was given goes with it, before a caller's handler runs.
		if (frame.failed && !aborted) frames.at(-2)?.takeBack(frame.given, frame.refs);
		if (aborted) return;
		if (frame.failed) {
			// What the terminated objects held in turn goes with the caller's statement.
			const depth = activity.depth--;
			try {
				yield collect(depth, frame.since);
			} finally {
				activity.depth = depth;
			}
		}
		// The run ends with an error nothing handled: what the terminated objects held stays.
		if (frame.failed) return;
		const collects = !frame.basic && due.size > 0;
		if (!outermost) {
			// The procedure's own objects are gone before the caller goes on.
			if (collects) yield collect(activity.depth, frame.since);
			return;
		}
		try {
			if (collects) yield collect(activity.depth, frame.since);
			yield collect(0, 0);
		} catch (error) {
			// An `End` in the last Class_Terminate has nothing left to stop: the call is over.
			if (!(error instanceof VbaAbort && error.reason === 'end')) throw error;
			due.take(0, 0);
		}
	} finally {
		frames.pop();
		activity.depth--;
		if (outermost) given = [];
		// What a failed run left behind belongs to no statement.
		if (frame.failed && outermost) due.take(0, 0);
	}
}

/**
 * Leaves a procedure. The caller's statement collects what that drops, after it has used the
 * result.
 */
export function finishObjects(result?: unknown): void {
	runNow(leaving(result));
}

/** `finishObjects` in a project whose Class_Terminate waits. */
export const finishObjectsAsync = (result?: unknown): Promise<void> => runLater(leaving(result));

/** Only called for storage proven private to one translated procedure. */
export function releaseLocals(...locals: (object | null)[]): void {
	const queue = new TerminationQueue<object>();
	for (const local of locals) {
		if (local === null) continue;
		const array = arrayStore(local);
		if (array) {
			for (const value of array.data) {
				if (value.vt !== VT.Object || value.v === null) continue;
				const item = fromValue(value);
				if (typeof item === 'object' && item !== null) queue.push(item, 0);
			}
			continue;
		}
		const instance = peek(local);
		if (typeof instance === 'object' && instance !== null) queue.push(instance, 0);
	}
	// The runtime suppresses errors raised by a termination hook and restores Err.
	collectTerminations(queue, 0, 0, session().err, (instance) => {
		const name = terminatorOf(instance);
		if (!name) return;
		const hook = read(instance, name);
		if (typeof hook === 'function') Reflect.apply(hook, instance, []);
	});
}

/** Evaluate the new instance first. A failed constructor leaves the previous reference intact. */
export function replaceLocal<T>(current: object | null, next: T): T {
	releaseLocals(current);
	return next;
}
