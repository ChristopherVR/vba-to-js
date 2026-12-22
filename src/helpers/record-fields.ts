// The fields of a record that do more than hold a value. An As New field creates its object on the
// first read of one that holds none, and so on the first read after `Set r.f = Nothing`. In a
// project with a Class_Terminate a record also holds the objects in its fields, for as long as a
// variable, an element or another record holds it. A copy of the record holds what they hold now.
import { escape, Holder, release, retain, type Value } from 'vba-interpreter/runtime';
import { arrayStore } from './array-store';
import { owners } from './references';
import { session } from './session';
import { toValue } from './values';

/** How the objects of a record's fields are made. */
export type Creators<T> = { readonly [K in keyof T]?: () => T[K] };

interface Fields {
	readonly create: Creators<any>;
	/** What each of these fields holds, without creating it. */
	readonly held: Record<string, unknown>;
	/** What each counted field starts with. */
	readonly empty: Record<string, unknown>;
	owner?: RecordHolder;
}

const records = new WeakMap<object, Fields>();

/** What counts the references to a record, and holds what is in its fields while there are any. */
class RecordHolder extends Holder {
	/** The fields are the record's own: nothing stores through `put`. */
	readonly slots: Value[] = [];
	private given = false;

	constructor(private readonly fields: Fields) {
		super();
	}

	get env() {
		return session();
	}

	protected override get contents(): readonly Value[] {
		return Object.keys(this.fields.empty).map((name) => toValue(this.fields.held[name]));
	}

	protected override get tracked(): boolean {
		return false;
	}

	override escape(): void {
		this.given = true;
		super.escape();
	}

	store(name: string, next: unknown): void {
		const { held } = this.fields;
		const old = held[name];
		held[name] = next;
		if (next === old) return;
		if (this.given) escape(toValue(next));
		if (!this.owned) return;
		retain(toValue(next));
		release(toValue(old));
	}
}

/** Puts accessors over the fields `names`, whose values are kept in `held`. */
function define(record: object, fields: Fields, names: readonly string[]): void {
	const { create, held } = fields;
	const store = (name: string, next: unknown): void => {
		if (fields.owner) fields.owner.store(name, next);
		else held[name] = next;
	};
	for (const name of names) {
		if (name in held) continue;
		held[name] = Reflect.get(record, name);
		const make = create[name] as (() => unknown) | undefined;
		Object.defineProperty(record, name, {
			enumerable: true,
			configurable: true,
			get: () => {
				if (make && (held[name] ?? null) === null) store(name, make());
				return held[name];
			},
			set: (next: unknown) => store(name, next),
		});
	}
}

function fieldsOf(record: object, create: Creators<any> = {}): Fields {
	let fields = records.get(record);
	if (!fields) {
		fields = { create, held: Object.create(null), empty: Object.create(null) };
		records.set(record, fields);
	}
	return fields;
}

/** `Type R: c As New Collection: End Type`: `record` with the fields of `create` made on use. */
export function autoFields<T extends object>(record: T, create: Creators<T>): T {
	define(record, fieldsOf(record, create), Object.keys(create));
	return record;
}

/** A record of a project with a Class_Terminate, whose fields `names` can hold objects. */
export function countedRecord<T extends object>(record: T, ...names: (keyof T & string)[]): T {
	const fields = fieldsOf(record);
	define(record, fields, names);
	for (const name of names) fields.empty[name] = fields.held[name];
	fields.owner = new RecordHolder(fields);
	owners.set(record, fields.owner);
	return record;
}

/** Empties the fields of a counted record, which its variable goes on holding. */
export function clearRecord(record: object): boolean {
	const fields = records.get(record);
	if (!fields?.owner) return false;
	for (const [name, empty] of Object.entries(fields.empty)) {
		const value = fields.held[name];
		const store = arrayStore(value);
		if (store) store.reset();
		else if (typeof value !== 'object' || value === null || !clearRecord(value))
			fields.owner.store(name, empty);
	}
	return true;
}

/** What a field of a record holds now, which reading it could change; undefined without one. */
export function heldField(record: object, name: string): { readonly value: unknown } | undefined {
	const held = records.get(record)?.held;
	if (held && name in held) return { value: held[name] };
	const field = Object.getOwnPropertyDescriptor(record, name);
	return field && 'value' in field ? { value: field.value } : undefined;
}

/** The fields of a record with what they hold now. */
export function heldFields(record: Record<string, unknown>): [string, unknown][] {
	const held = records.get(record)?.held;
	return Object.keys(record).map((k) => [k, held && k in held ? held[k] : record[k]]);
}

/** A copy of a record made field by field with `each`. */
export function copyFields(
	record: Record<string, unknown>,
	each: (value: unknown) => unknown,
): Record<string, unknown> {
	const fields = records.get(record);
	const copy = Object.fromEntries(heldFields(record).map(([k, value]) => [k, each(value)]));
	if (!fields) return copy;
	autoFields(copy, fields.create);
	if (!fields.owner) return copy;
	countedRecord(copy, ...Object.keys(fields.empty));
	Object.assign(fieldsOf(copy).empty, fields.empty);
	return copy;
}
