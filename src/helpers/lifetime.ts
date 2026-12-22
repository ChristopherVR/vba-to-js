import {
	TerminationQueue,
	VT,
	collectTerminations,
	retain,
	release,
	escape,
	type Value,
	VbaAbort,
} from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { find, read } from './lookup';
import { session } from './session';
import { fromValue, toValue } from './values';
import { queues, terminateAsync, type Instance } from './references';

/** Looking at a local during cleanup must never trigger its constructor. */
const currentInstance = new WeakMap<object, () => object | null>();

export function registerAutoNew(cell: object, peek: () => object | null): void {
	currentInstance.set(cell, peek);
}

/** Calls between translated procedures are synchronous. Each owns its own queue
 * so a nested statement cannot collect its caller's argument temporaries. */
class ObjectFrame {
	readonly queue = new TerminationQueue<Instance>();
	readonly subjects = new Map<number, Value>();
	readonly temporary: Value[] = [];
	locals: Value[] = [];
	ended = false;

	collect(): void {
		for (const v of this.temporary) release(v);
		this.temporary.length = 0;
		collectTerminations(
			this.queue,
			0,
			0,
			session().err,
			(o) => o.terminate(),
			undefined,
			session(),
		);
	}
}

const frames: ObjectFrame[] = [];

export function beginObjects(): void {
	if (frames.length >= session().limits.maxCallDepth)
		throw new VbaAbort('limit', 'Object call depth exceeded');
	const frame = new ObjectFrame();
	frames.push(frame);
	queues.push(frame.queue);
}

export function endLifetimes(): void {
	for (const frame of frames) frame.ended = true;
}

/** Stores into modules and fields may outlive all currently executing procedures. */
export function escapeReference<T>(value: T): T {
	escape(toValue(value));
	return value;
}

function snapshot(value: unknown): Value {
	const peek = typeof value === 'object' && value !== null && currentInstance.get(value);
	return toValue(peek ? peek() : value);
}

/** Acquire new references before dropping old ones. This also handles self-assignment. */
export function syncObjects(...locals: unknown[]): void {
	const frame = frames.at(-1)!;
	const next = locals.map(snapshot);
	for (const value of next) retain(value);
	for (const value of frame.locals) release(value);
	frame.locals = next;
	frame.collect();
}

/** An abnormal transfer out of With keeps the subject until re-entry or procedure exit. */
export function withSubject(slot: number, subject?: unknown): void {
	const frame = frames.at(-1)!;
	const old = frame.subjects.get(slot);
	const next = snapshot(subject);
	retain(next);
	if (old) release(old);
	frame.subjects.set(slot, next);
	frame.collect();
}

/** Transfer the result to the calling statement before releasing this procedure. */
export function finishObjects(result?: unknown): void {
	const frame = frames.at(-1)!;
	try {
		if (frame.ended) return;
		const caller = frames.at(-2);
		const returned = snapshot(result);
		if (returned.vt === VT.Object && returned.v) {
			if (caller) {
				retain(returned);
				caller.temporary.push(returned);
			} else escape(returned);
		}
		for (const value of frame.locals.reverse()) {
			if (value.vt === VT.Array) value.v.releaseAll();
			else release(value);
		}
		for (const subject of frame.subjects.values()) release(subject);
		frame.collect();
	} finally {
		frames.pop();
		queues.pop();
	}
}

/** Only called for storage proven private to one translated procedure. */
export function releaseLocals(...locals: (object | null)[]): void {
	const due = new TerminationQueue<object>();
	for (const local of locals) {
		if (local === null) continue;
		const array = arrayStore(local);
		if (array) {
			for (const value of array.data) {
				if (value.vt !== VT.Object || value.v === null) continue;
				const item = fromValue(value);
				if (typeof item === 'object' && item !== null) due.push(item, 0);
			}
			continue;
		}
		const peek = currentInstance.get(local);
		const instance = peek ? peek() : local;
		if (instance !== null) due.push(instance, 0);
	}
	// The runtime suppresses errors raised by a termination hook and restores Err.
	collectTerminations(due, 0, 0, session().err, (instance) => {
		const name = find(instance, ['Class_Terminate']);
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

/** Ends the objects a statement dropped, one after the other, when a Class_Terminate waits. */
async function collectAsync(frame: ObjectFrame): Promise<void> {
	for (const v of frame.temporary) release(v);
	frame.temporary.length = 0;
	await collectTerminations(frame.queue, 0, 0, session().err, terminateAsync, undefined, session());
}

/** `syncObjects` in a project whose Class_Terminate waits. */
export async function syncObjectsAsync(...locals: unknown[]): Promise<void> {
	const frame = frames.at(-1)!;
	const next = locals.map(snapshot);
	for (const value of next) retain(value);
	for (const value of frame.locals) release(value);
	frame.locals = next;
	await collectAsync(frame);
}

/** `withSubject` in a project whose Class_Terminate waits. */
export async function withSubjectAsync(slot: number, subject?: unknown): Promise<void> {
	const frame = frames.at(-1)!;
	const old = frame.subjects.get(slot);
	const next = snapshot(subject);
	retain(next);
	if (old) release(old);
	frame.subjects.set(slot, next);
	await collectAsync(frame);
}

/** `finishObjects` in a project whose Class_Terminate waits. */
export async function finishObjectsAsync(result?: unknown): Promise<void> {
	const frame = frames.at(-1)!;
	try {
		if (frame.ended) return;
		const caller = frames.at(-2);
		const returned = snapshot(result);
		if (returned.vt === VT.Object && returned.v) {
			if (caller) {
				retain(returned);
				caller.temporary.push(returned);
			} else escape(returned);
		}
		for (const value of frame.locals.reverse()) {
			if (value.vt === VT.Array) value.v.releaseAll();
			else release(value);
		}
		for (const subject of frame.subjects.values()) release(subject);
		await collectAsync(frame);
	} finally {
		frames.pop();
		queues.pop();
	}
}
