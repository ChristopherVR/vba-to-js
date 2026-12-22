// VarPtr, StrPtr, ObjPtr, AddressOf and `Not arr`: opaque addresses (the runtime's
// `AddressSpace`), which a program can compare and test for zero but nothing can read through.
// Generated code makes a reference to a variable anew each time it needs one, so in a program that
// uses VarPtr such a reference carries a key for the variable behind it, which is what has the
// address.
import {
	assignRecord,
	not,
	escape,
	tempRef,
	VbaRuntimeError,
	vLLng,
	type Ref,
	type Udt,
	type Value,
	type VbaArray,
	type VbaSession,
} from 'vba-interpreter/runtime';

/** An array element passed by reference. */
/** Stores into an element; a record there is storage, so it takes the fields and stays itself. */
export function setElement(array: VbaArray, at: readonly number[], value: Value): void {
	if (array.elemVt === 36 && value.vt === 36) {
		const old = array.get(at);
		if (old.vt === 36 && old.v.type === value.v.type) return assignRecord(old.v, value.v);
	}
	array.set(at, value);
}

export class ElementRef implements Ref {
	readonly at: readonly number[];
	constructor(
		readonly array: VbaArray,
		at: readonly number[],
	) {
		this.at = [...at];
	}
	get(): Value {
		return this.array.get(this.at);
	}
	set(value: Value): void {
		setElement(this.array, this.at, value);
	}
}

/** A field of a record passed by reference. */
export class FieldRef implements Ref {
	constructor(
		readonly record: Udt,
		readonly field: string,
	) {}
	get(): Value {
		const v = this.record.get(this.field);
		if (v.vt !== 9 || v.v !== null) return v;
		// A field declared As New gets its object when it is used.
		const { type } = this.record;
		const create = type.fields[type.fieldIndex(this.field)]?.create;
		if (!create) return v;
		this.set(create());
		return this.record.get(this.field);
	}
	set(value: Value): void {
		// A record does not count the objects its fields hold.
		escape(value);
		this.record.set(this.field, value);
	}
}

export class Addresses {
	/** Variables behind references, and per owner (a frame, an instance) its variables' keys. */
	private readonly behind = new WeakMap<Ref, object>();
	private readonly owned = new WeakMap<object, Map<string, object>>();
	private readonly program = {};

	constructor(private readonly session: VbaSession) {}

	/** A new activation: the owner of its locals' keys. */
	readonly fk = (): object => ({});

	/** The key of variable `name` of `owner` (null: the program). */
	readonly vk = (owner: object | null, name: string): object => {
		const of = owner ?? this.program;
		let keys = this.owned.get(of);
		if (!keys) this.owned.set(of, (keys = new Map()));
		let key = keys.get(name);
		if (!key) keys.set(name, (key = {}));
		return key;
	};

	/** `ref`, known as a reference to the variable of `key`. */
	readonly kr = (ref: Ref, key: object): Ref => {
		this.behind.set(ref, key);
		return ref;
	};

	readonly varPtr = (ref: Ref): Value => {
		const { addresses } = this.session;
		if (ref instanceof ElementRef) return vLLng(BigInt(addresses.element(ref.array, ref.at)));
		if (ref instanceof FieldRef) {
			const index = ref.record.type.fields.findIndex(
				(f) => f.name.toLowerCase() === ref.field.toLowerCase(),
			);
			return vLLng(BigInt(addresses.field(ref.record, index)));
		}
		const key = this.behind.get(ref);
		const v = key ? ref.get() : undefined;
		if (v?.vt === 8192) throw new VbaRuntimeError(13);
		// A record variable's address is its first field's.
		if (v?.vt === 36) return vLLng(BigInt(addresses.field(v.v, 0)));
		return vLLng(BigInt(addresses.of(key ?? ref)));
	};

	readonly strPtr = (v: Value): Value =>
		this.session.addresses.string(v.vt === 8 ? v : tempRef(v).get());

	/** `slot`: which interface the object is held as, counted from 1 (0: its own class). */
	readonly objPtr = (v: Value, slot = 0): Value => {
		if (v.vt !== 9) throw new VbaRuntimeError(424);
		const { addresses } = this.session;
		if (v.v === null || slot === 0) return addresses.object(v.v);
		return vLLng(BigInt(addresses.of(v.v, 24)) + BigInt(slot * 8));
	};

	/** `AddressOf p`: `name` is the procedure's qualified name. */
	readonly procPtr = (name: string): Value =>
		vLLng(BigInt(this.session.addresses.of(this.vk(null, `AddressOf ${name}`))));

	/**
	 * `Not arr` of an array variable: VBA complements the address of the array's descriptor, so
	 * `(Not arr) = -1` tests for a dynamic array without storage.
	 */
	readonly notArr = (a: VbaArray): Value =>
		not(this.session.addresses.array(a), true, this.session);
}
