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
} from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { drop, hold, isCell, peek } from './counted';
import { read, terminatorOf } from './lookup';
import { activity, due, owners } from './references';
import { runtimeObject } from './runtime-object';
import { session } from './session';
import { runLater, runNow, type Steps } from './steps';
import type { Ref } from './types';
import { fromValue, toValue } from './values';

type Slots = () => readonly unknown[];

/** The variables of a procedure or a module, with the references they were last seen to hold. */
class Variables {
	private held: unknown[] = [];
	constructor(public slots: Slots) {}

	/** Acquires every new reference before dropping an old one. */
	update(): void {
		const next = this.slots();
		const old = this.held;
		let changed = next.length !== old.length;
		for (let i = 0; i < next.length; i++) {
			if (next[i] === old[i]) continue;
			changed = true;
			if (!isCell(next[i])) hold(next[i]);
		}
		if (!changed) return;
		this.held = [...next];
		for (let i = 0; i < old.length; i++) if (next[i] !== old[i] && !isCell(old[i])) drop(old[i]);
	}

	/** Leaving releases the variables in reverse order. */
	leave(): void {
		this.update();
		for (const value of this.held.reverse()) drop(peek(value));
	}
}

const modules: Variables[] = [];

/**
 * One activation of a translated procedure. A caller waits for the procedures it calls, so the
 * innermost one is always the last, also while an asynchronous one waits for the host.
 */
class ObjectFrame {
	readonly since = due.mark;
	readonly variables: Variables;
	readonly subjects = new Map<number, unknown>();
	private borrowed: unknown[] = [];
	failure: unknown;
	failed = false;

	constructor(
		slots: Slots,
		private readonly me: unknown,
	) {
		this.variables = new Variables(slots);
		hold(me);
		this.variables.update();
	}

	/** Holds an argument, and what the callee stores in its place when it is a cell. */
	borrow(value: unknown): void {
		const first = peek(value);
		hold(first);
		this.borrowed.push(first);
		if (isCell(value)) this.borrowed.push(value);
	}

	/** Gives up the arguments in the order of the call, and the cells made for them after it. */
	giveBack(): void {
		const values = this.borrowed;
		if (!values.length) return;
		this.borrowed = [];
		for (const value of values) if (!isCell(value)) drop(value);
		for (const value of values.reverse()) if (isCell(value)) drop(peek(value));
	}

	leave(): void {
		this.giveBack();
		this.variables.leave();
		for (const [, subject] of [...this.subjects].sort(([a], [b]) => a - b)) drop(subject);
		drop(this.me);
	}
}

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
 * `cells` are the ByRef parameters that JavaScript can call the procedure with.
 */
export function beginObjects(
	slots: Slots = () => [],
	me: object | null = null,
	cells: readonly (Ref<any> | undefined)[] = [],
): void {
	if (frames.length >= session().limits.maxCallDepth)
		throw new VbaAbort('limit', 'Object call depth exceeded');
	activity.depth++;
	if (!frames.length) given = cells.filter((c) => c !== undefined && !isCell(c)) as Ref<unknown>[];
	frames.push(new ObjectFrame(slots, me));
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
	escape(toValue(value));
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

/** Notices what a loop header stored, before the loop's body runs. */
export function holdObjects(): void {
	escapeGiven();
	for (const module of modules) module.update();
	frames.at(-1)?.variables.update();
}

function endStatement(locals: unknown[] = []): undefined | Promise<void> {
	const frame = frames.at(-1);
	if (!frame) return undefined;
	// Code translated before `beginObjects` took the variables passes them each time.
	if (locals.length) frame.variables.slots = () => locals;
	holdObjects();
	frame.giveBack();
	return due.size ? collect(activity.depth, frame.since) : undefined;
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

/** An object made for an argument lives until the calling statement ends. */
export function heldObject<T>(value: T): T {
	frames.at(-1)?.borrow(value);
	return value;
}

/** An error trapped by the procedure ends the statement that raised it. */
export function trapObjects(): void {
	frames.at(-1)?.giveBack();
}

/**
 * Holds what a With block or a For Each works on until the block ends (`withSubject(slot)`). A jump
 * or an error out of the block keeps it until the block starts again or the procedure leaves.
 */
export function withSubject(slot: number): void;
export function withSubject<T>(slot: number, subject: T): T;
export function withSubject(slot: number, subject?: unknown): unknown {
	const subjects = frames.at(-1)!.subjects;
	const old = subjects.get(slot);
	hold(subject);
	subjects.set(slot, subject);
	drop(old);
	return subject;
}

/** An error leaving a procedure: its objects terminate before a caller's handler runs. */
export function failObjects(error: unknown): unknown {
	const frame = frames.at(-1);
	if (frame) {
		frame.failed = true;
		frame.failure = error;
	}
	return error;
}

/** What JavaScript receives from the outermost procedure never terminates. */
function escapeResult(result: unknown): void {
	const store = arrayStore(result);
	if (store) for (const v of store.values()) escape(v);
	else if (toValue(result).vt === VT.Object) escapeReference(result);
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
		// What the failed procedure was given goes with it, before a caller's handler runs.
		if (frame.failed && !aborted) frames.at(-2)?.giveBack();
		frame.leave();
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
		if (outermost) yield collect(0, 0);
	} finally {
		frames.pop();
		activity.depth--;
		if (outermost) given = [];
		// What an aborted run left behind belongs to no statement.
		if (aborted && outermost) due.take(0, 0);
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
