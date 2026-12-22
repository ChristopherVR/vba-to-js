// The As New fields of a record: the first read of one that holds no object creates it, and so
// does the first read after `Set r.f = Nothing`. A copy of the record copies what they hold now.

/** How the objects of a record's fields are made. */
export type Creators<T> = { readonly [K in keyof T]?: () => T[K] };

interface Auto {
	readonly create: Creators<any>;
	/** What each field holds, without creating it. */
	readonly held: Record<string, unknown>;
}

const records = new WeakMap<object, Auto>();

/** `Type R: c As New Collection: End Type`: `record` with the fields of `create` made on use. */
export function autoFields<T extends object>(record: T, create: Creators<T>): T {
	const held: Record<string, unknown> = Object.create(null);
	for (const [name, make] of Object.entries(create) as [string, () => unknown][]) {
		held[name] = Reflect.get(record, name) ?? null;
		Object.defineProperty(record, name, {
			enumerable: true,
			configurable: true,
			get: () => (held[name] ??= make()),
			set: (next: unknown) => {
				held[name] = next;
			},
		});
	}
	records.set(record, { create, held });
	return record;
}

/** The fields of a record with what they hold now, which reading them could change. */
export function heldFields(record: Record<string, unknown>): [string, unknown][] {
	const held = records.get(record)?.held;
	return Object.keys(record).map((k) => [k, held && k in held ? held[k] : record[k]]);
}

/** A copy of a record made field by field with `each`. */
export function copyFields(
	record: Record<string, unknown>,
	each: (value: unknown) => unknown,
): Record<string, unknown> {
	const auto = records.get(record);
	const copy = Object.fromEntries(heldFields(record).map(([k, value]) => [k, each(value)]));
	return auto ? autoFields(copy, auto.create) : copy;
}
