// The awaited forms of the helpers that run a translated function (`On Error Resume Next`, named
// arguments, a Property Let after its value), create an object, raise an event or keep a loop's
// place, and the call depth of procedures that wait.
import { brokenCursor, brokenLoop, keeping } from './broken-loop';
import { checkVariable, type EachMode } from './loops';
import {
	debugPrint,
	flushDebug,
	ForEachCursor,
	VbaRuntimeError,
	type VbaSession,
} from 'vba-interpreter/runtime';
import type { VbaTypeName } from '../bridge/types';
import { eachSource } from './async-members';
import { VbEvent } from './events';
import { registerCell, replace } from './counted';
import { captureError } from './errors';
import { dropLoop, syncObjectsAsync } from './lifetime';
import { ArrayCursor, endLast, leftOpen } from './loop-cursor';
import { machineState } from './machine-state';
import { Debug, flushLater, printParts } from './objects';
import { orderedArgs } from './runtime-object';
import { refusedElement, type AnyClass } from './object-checks';
import { session } from './session';
import type { Ref } from './types';
import { fromVariant, toValue, type Variant } from './values';

/** The procedures running, for each session. */
const depths = new WeakMap<VbaSession, number>();

/**
 * Enters a procedure that waits and can call itself: awaiting leaves JavaScript's stack, which
 * otherwise ends an endless recursion, so the calls are counted (error 28 past the limit).
 */
export function enterCall(): void {
	const s = session();
	const depth = depths.get(s) ?? 0;
	if (depth >= s.limits.maxCallDepth) throw new VbaRuntimeError(28);
	depths.set(s, depth + 1);
}

/** Leaves the procedure; the outermost one prints the line `Debug.Print x;` left open. */
export function leaveCall(): void {
	const s = session();
	const depth = Math.max(0, (depths.get(s) ?? 0) - 1);
	depths.set(s, depth);
	if (depth === 0) flushDebug(s);
}

/** `Debug` where procedures wait: a line left open stays open across an await. */
export const DebugAsync = {
	Zone: Debug.Zone,
	Keep: Debug.Keep,
	Assert: Debug.Assert,
	Print(...items: Variant[]): void {
		const s = session();
		debugPrint(s, printParts(items));
		if (s.debugLine?.open && !depths.get(s)) flushLater(s);
	},
};

/** The parts of `Err` that run a function of the procedure, which may wait. */
export const ErrAsync = {
	/** `Err.capture` with a handler that waits. */
	async capture(e: unknown, recover?: () => unknown): Promise<VbaRuntimeError> {
		const failure = captureError(e);
		if (recover) {
			await recover();
			session().err.clear();
		}
		return failure;
	},
	/** `Err.resumeTest` with a test or a handler that waits. */
	async resumeTest(
		test: () => boolean | Promise<boolean>,
		recover?: () => unknown,
	): Promise<boolean> {
		try {
			return await test();
		} catch (e) {
			await ErrAsync.capture(e, recover);
			return true;
		}
	},
	/** `Err.resumeSubject` with an object or a handler that waits. */
	async resumeSubject<T>(subject: () => T | Promise<T>, recover?: () => unknown): Promise<T> {
		try {
			return await subject();
		} catch (e) {
			await ErrAsync.capture(e, recover);
			return null as T;
		}
	},
	/** `Err.resumeItems` with a collection or a handler that waits. */
	async resumeItems<T>(
		items: () => Iterable<T> | Promise<Iterable<T>>,
		recover?: () => unknown,
		item: readonly NoInfer<T>[] = [],
	): Promise<Iterable<T>> {
		try {
			return await items();
		} catch (e) {
			await ErrAsync.capture(e, recover);
			return brokenLoop(item, e);
		}
	},
};

/** Named arguments whose values wait, evaluated one after the other in parameter order. */
export async function boundArgsAsync<const T extends readonly string[]>(
	names: T,
	...args: unknown[]
): Promise<{ [K in keyof T]: Variant }> {
	const placed = orderedArgs(names, ...args) as readonly ((() => unknown) | undefined)[];
	const out: unknown[] = [];
	for (let i = 0; i < placed.length; i++) out[i] = await placed[i]?.();
	return out as { [K in keyof T]: Variant };
}

/** The right side of an assignment, then the indices of a store that waits. */
export async function vbStorePropertyAsync<const T>(
	value: T,
	store: (value: T) => unknown,
): Promise<void>;
export async function vbStorePropertyAsync<O, T>(
	object: O,
	value: T,
	store: (object: O, value: T) => unknown,
): Promise<void>;
export async function vbStorePropertyAsync(...args: unknown[]): Promise<void> {
	const store = args.pop() as (...given: unknown[]) => unknown;
	await store(...args);
}

/** What initializes a new object: `LoadAsync` for a form, else its Class_Initialize. */
type Initialize = (object: object) => unknown;

const classInitialize: Initialize = (object) => {
	const initialize: unknown = Reflect.get(object, 'Class_Initialize');
	return typeof initialize === 'function' ? Reflect.apply(initialize, object, []) : undefined;
};

/** `New Score` for a class whose Class_Initialize waits, or a form. */
export async function vbNew<T extends object>(ctor: new () => T, init?: Initialize): Promise<T> {
	return ready(vbNewLater(ctor, init));
}

/** Objects made and not initialized yet. */
const fresh = new WeakMap<object, Initialize>();

/** An element of `Dim a(3) As New Score`: made where it is read, initialized by `ready`. */
export function vbNewLater<T extends object>(
	ctor: new () => T,
	init: Initialize = classInitialize,
): T {
	const object = new ctor();
	fresh.set(object, init);
	return object;
}

/** `await ready(a[1])`: the element, its Class_Initialize run the first time. */
export async function ready<T>(object: T): Promise<T> {
	const init = typeof object === 'object' && object !== null ? fresh.get(object) : undefined;
	if (!init || !fresh.delete(object as object)) return object;
	try {
		await init(object as object);
	} catch (e) {
		fresh.set(object as object, init);
		throw e;
	}
	return object;
}

/**
 * A variable declared As New for such a class. Reading it gives the object, or a Promise of it
 * the first time, so every read is awaited.
 */
export function autoNewAsync<T extends object>(create: () => Promise<T>): Ref<T> {
	let current: T | null = null;
	let creating = false;
	const make = async (): Promise<T> => {
		// Class_Initialize reads the variable it is creating the object for.
		if (creating) throw new VbaRuntimeError(28);
		creating = true;
		try {
			return (current = replace(await create(), current));
		} finally {
			creating = false;
		}
	};
	const cell = {
		get value(): T {
			return current ?? (make() as unknown as T);
		},
		set value(next: T) {
			current = replace(next, current);
		},
	};
	registerCell(cell, () => current);
	return cell;
}

/** An As New variable passed ByRef: the procedure called reads an object that exists. */
export async function ownCell<T>(cell: Ref<T>): Promise<Ref<T>> {
	await ready(await cell.value);
	return cell;
}

const instances = new WeakMap<VbaSession, WeakMap<object, Ref<object>>>();

/** The default instance of such a class (see `predeclared`). */
export async function predeclaredAsync<T extends object>(ctor: new () => T): Promise<T> {
	const s = session();
	const cells = instances.get(s) ?? new WeakMap<object, Ref<object>>();
	instances.set(s, cells);
	const cell = cells.get(ctor) ?? autoNewAsync<object>(() => vbNew(ctor));
	cells.set(ctor, cell);
	return (await cell.value) as T;
}

/** An event whose handlers may wait: `await this.Changed.raise(5)` runs them in order. */
export class VbEventAsync<A extends unknown[] = unknown[]> extends VbEvent<A> {
	override async raise(...args: A): Promise<void> {
		// `VbEvent` keeps its handlers private, in the declarations of every project too.
		for (const handler of [...this['handlers']]) await handler(...args);
	}
}

/** The loops of a resumable procedure, one of which goes over an object that may wait. */
class MachineStateAsync {
	private readonly state = machineState();
	readonly selected: Variant[] = this.state.selected;
	private readonly cursors = new Map<
		number,
		ForEachCursor | Iterator<Variant> | AsyncIterator<Variant>
	>();

	private readonly copying = new Set<number>();

	begin(
		slot: number,
		place: Ref<Variant>,
		type: VbaTypeName,
		...range: [first: Variant, last: Variant, delta?: Variant]
	): boolean {
		return this.state.begin(slot, place, type, ...range);
	}

	advance(slot: number, place?: Ref<Variant>, type?: VbaTypeName, steps?: boolean): boolean {
		return this.state.advance(slot, place, type, steps);
	}

	async openEach(
		slot: number,
		collection: Variant,
		mode?: EachMode,
		into?: Ref<Variant>,
	): Promise<void> {
		endLast(this.cursors.get(slot));
		try {
			checkVariable(into);
			const value = toValue(collection);
			if (value.vt < 8192 && value.vt !== 9 && mode === 'object') throw new VbaRuntimeError(424);
			if (value.vt !== 9 || !value.v) {
				this.cursors.set(
					slot,
					value.vt === 8192
						? new ArrayCursor(value, this.copying.has(slot))
						: new ForEachCursor(value),
				);
				return;
			}
			const source = await eachSource(collection, undefined, mode);
			this.cursors.set(
				slot,
				Symbol.asyncIterator in source ? source[Symbol.asyncIterator]() : source[Symbol.iterator](),
			);
		} catch (error) {
			dropLoop(collection);
			this.cursors.set(slot, brokenCursor(error));
			throw error;
		}
	}

	vacant(slot: number, value: Variant): Variant {
		endLast(this.cursors.get(slot));
		return value;
	}

	async fetch(
		slot: number,
		target: Ref<Variant>,
		none?: null,
		...classes: readonly AnyClass[]
	): Promise<boolean> {
		const more = await this.next(slot, target, none, classes);
		await syncObjectsAsync();
		return more;
	}

	private async next(
		slot: number,
		target: Ref<Variant>,
		none: null | undefined,
		classes: readonly AnyClass[],
	): Promise<boolean> {
		const cursor = this.cursors.get(slot);
		if (!cursor) return false;
		const held = (item: Variant): Variant => {
			const refused = none === null ? refusedElement(item, classes) : undefined;
			if (refused?.clears) target.value = none;
			if (refused) throw new VbaRuntimeError(refused.number);
			return item;
		};
		if (cursor instanceof ForEachCursor) {
			const more = await cursor.next();
			if (!more && cursor.broken) session().err.capture(new VbaRuntimeError(92));
			if (cursor.broken) {
				// It empties a Variant only.
				if (!more && none === undefined && !keeping.has(cursor)) target.value = undefined;
				return more;
			}
			target.value = more ? held(fromVariant(cursor.current)) : none;
			return more;
		}
		const result = await cursor.next();
		target.value = result.done ? none : held(await result.value);
		return !result.done;
	}

	async closeEach(slot: number, opens: boolean | 'copy' = false): Promise<void> {
		const cursor = this.cursors.get(slot);
		if (opens === 'copy') this.copying.add(slot);
		if (opens && leftOpen(cursor)) return;
		if (opens) this.cursors.set(slot, ForEachCursor.broken());
		else this.cursors.delete(slot);
		if (cursor instanceof ForEachCursor) cursor.close();
		else await cursor?.return?.();
	}

	async closeAll(): Promise<void> {
		for (const slot of this.cursors.keys()) await this.closeEach(slot);
	}
}

export const machineStateAsync = () => new MachineStateAsync();
