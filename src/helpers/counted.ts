// Storage that counts the references it holds, in projects with a Class_Terminate: the cells of
// variables passed ByRef or declared As New, and the fields of an instance. A store keeps the new
// reference before it drops the old one; an instance gives its fields' references up when it
// terminates, in the order the class declares them, as the compiled program does.
import { release, retain } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { clearRecord } from './record-fields';
import { unhookEvents } from './events';
import { activity, due, Instance, owners } from './references';
import type { Ref } from './types';
import { toValue } from './values';

/** Reads what a cell holds now, without creating the object of an As New variable. */
const cells = new WeakMap<object, () => unknown>();

export function registerCell(cell: object, peek: () => unknown): void {
	cells.set(cell, peek);
}

const isReference = (value: unknown): value is object =>
	typeof value === 'object' && value !== null;

/** What a counting cell holds, or the value itself when it is no cell. */
export function peek(value: unknown): unknown {
	const read = isReference(value) && cells.get(value);
	return read ? read() : value;
}

/** Whether `value` is a cell that counts for itself. */
export const isCell = (value: unknown): boolean => isReference(value) && cells.has(value);

/** Keeps an object, or an array or a record with the objects in it. */
export function hold(value: unknown): void {
	if (isReference(value)) retain(toValue(value));
}

/** Gives it up: an array or a record that nothing holds any more gives up what is in it. */
export function drop(value: unknown): void {
	if (isReference(value)) release(toValue(value));
}

/** Empties an array or a record, which its variable goes on holding. */
function emptied(value: unknown): boolean {
	const store = arrayStore(value);
	store?.reset();
	return store !== undefined || (isReference(value) && clearRecord(value));
}

/** A store over `old`: the same value again changes nothing. */
export function replace<T>(next: T, old: unknown): T {
	if (next !== old) {
		hold(next);
		drop(old);
	}
	return next;
}

/** `ref(value)` for a variable that can hold an object: the callee's stores are counted too. */
export function objectRef<T>(value: T): Ref<T> {
	let current = value;
	hold(value);
	const cell: Ref<T> = {
		get value(): T {
			return current;
		},
		set value(next: T) {
			current = replace(next, current);
		},
	};
	registerCell(cell, () => current);
	return cell;
}

/** `objectRef` for an expression in parentheses, which VBA passes as a copy. */
export const objectRefCopy = objectRef;

/**
 * Counts the references to a new instance, and those its `fields` hold. An instance starts with
 * none, so one that nothing keeps terminates at the end of the statement; one JavaScript makes
 * for itself, outside every translated procedure, never does.
 */
export function ownObjects(target: object, ...fields: string[]): void {
	const drops: (() => void)[] = [];
	const instance = new Instance(target, () => {
		for (const dropField of drops) dropField();
	});
	owners.set(target, instance);
	for (const name of fields) {
		let current: unknown = Reflect.get(target, name);
		// Only a Variant starts as Empty.
		const variant = current === undefined;
		if (isCell(current)) {
			const cell = current;
			drops.push(() => drop(peek(cell)));
			continue;
		}
		hold(current);
		Object.defineProperty(target, name, {
			configurable: true,
			enumerable: true,
			get: () => current,
			set: (next: unknown) => {
				current = replace(next, current);
			},
		});
		drops.push(() => {
			const old = current;
			unhookEvents(target, name);
			// A Class_Terminate that kept the instance can go on storing in its arrays and records.
			if (!variant && emptied(old)) return;
			if (variant) current = undefined;
			else if (isReference(old)) current = null;
			drop(old);
		});
	}
	if (activity.depth === 0) instance.escape();
	else due.push(instance, activity.depth);
}
