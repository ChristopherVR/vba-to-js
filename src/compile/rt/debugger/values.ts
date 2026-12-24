// What a debugger is shown: copies of primitives, never the values themselves. Nothing here runs
// program or host code: references a host supplied are not read, default members are not called
// and an As New variable stays Nothing.
import {
	Cell,
	EMPTY,
	NOTHING,
	Udt,
	VbaArray,
	typeNameOf,
	vArr,
	type Ref,
	type Value,
} from 'vba-interpreter/runtime';
import type { DebugField, DebugTable } from '../../abi/debug-table';
import type { Adapter } from '../adapt';
import { ElementRef, FieldRef } from '../addresses';
import { ClassInstance } from '../classes';
import { HeldCell } from '../held-cell';
import { isLazy } from '../lazy';
import type { DebugLocal, DebugMember, DebugValue } from './types';

export const LIMITS = { frames: 32, slots: 32, name: 128, text: 256, members: 100 } as const;

const OPAQUE = { vt: 9, typeName: 'Object', value: null } as const;

// Even a Variant variable may hold a value supplied by a host. Only take own data properties.
const field = (o: object, k: string): unknown => Object.getOwnPropertyDescriptor(o, k)?.value;

/** A scalar as text, number or Boolean; undefined for anything else. */
function primitive(name: string, data: unknown): DebugLocal | undefined {
	if (!data || typeof data !== 'object') return undefined;
	const vt = field(data, 'vt');
	if (typeof vt !== 'number') return undefined;
	const v = field(data, 'v');
	switch (vt) {
		case 0:
		case 1:
			return { name, vt, value: null };
		case 2:
		case 3:
		case 4:
		case 5:
		case 7:
		case 10:
		case 17:
			return typeof v === 'number' ? { name, vt, value: v } : undefined;
		case 11:
			return typeof v === 'boolean' ? { name, vt, value: v } : undefined;
		case 8: {
			if (typeof v !== 'string') return undefined;
			if (v.length > LIMITS.text)
				return { name, vt, value: v.slice(0, LIMITS.text), truncated: true };
			const tail = field(data, 'tailByte');
			return { name, vt, value: v, ...(typeof tail === 'number' ? { tailByte: tail } : {}) };
		}
		case 6:
		case 14:
		case 20: {
			const scale = vt === 14 ? field(data, 's') : vt === 6 ? 4 : 0;
			const text = decimalText(v, scale);
			return text === undefined ? undefined : { name, vt, value: text };
		}
		default:
			return undefined;
	}
}

/** `v / 10^scale` as exact text. */
function decimalText(v: unknown, scale: unknown): string | undefined {
	if (typeof v !== 'bigint' || v <= -(1n << 96n) || v >= 1n << 96n) return undefined;
	if (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 0 || scale > 28)
		return undefined;
	const digits = (v < 0n ? -v : v).toString().padStart(scale + 1, '0');
	const text = scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits;
	return (v < 0n ? '-' : '') + text;
}

/** The subscripts of the element at a storage offset (the first varies fastest). */
function indices(a: VbaArray, offset: number): number[] {
	return a.bounds.map((b) => {
		const size = b.hi - b.lo + 1;
		const index = b.lo + (offset % size);
		offset = Math.floor(offset / size);
		return index;
	});
}

function read(o: ClassInstance, { key, repr, vt }: DebugField, adapter: Adapter): Value {
	const x = o.f[key];
	if (repr === 'raw') return adapter.box(vt, x);
	return repr === 'array' ? vArr(x as VbaArray) : (x as Value);
}

/** What the variable `name` of the class of `o` holds, if it has one and it needs no object made. */
export function fieldValue(
	o: ClassInstance,
	name: string,
	classes: DebugTable['classes'],
	adapter: Adapter,
): Value | undefined {
	const fields = classes.get(o.cls.options.name.toLowerCase());
	const field = fields?.find((f) => f.name.toLowerCase() === name);
	const value = field && read(o, field, adapter);
	return field?.isNew && value?.vt === 9 && value.v === null ? undefined : value;
}

export class ValueReader {
	private readonly own = new WeakSet<Ref>();

	constructor(
		private readonly classes: DebugTable['classes'],
		private readonly adapter: Adapter,
	) {}

	/** Marks a reference over a variable of the program. */
	mark<T extends Ref>(ref: T): T {
		this.own.add(ref);
		return ref;
	}

	/** A scalar variable, for the snapshot. An element or field passed ByRef is left out. */
	local(name: string, ref: Ref): DebugLocal | undefined {
		return primitive(name, this.variable(ref));
	}

	/** What a variable holds; Nothing for a reference only its host can read. */
	stored(ref: Ref): Value {
		if (ref instanceof ElementRef) {
			try {
				return ref.get();
			} catch {
				// Its array was erased while the procedure runs.
				return EMPTY;
			}
		}
		if (ref instanceof FieldRef) return ref.get();
		return this.variable(ref) ?? NOTHING;
	}

	private variable(ref: Ref): Value | undefined {
		// Looking at a variable declared As New does not make its object.
		if (this.own.has(ref) || ref instanceof HeldCell) return isLazy(ref) ? ref.peek() : ref.get();
		return ref instanceof Cell ? (field(ref, 'value') as Value | undefined) : undefined;
	}

	/** Describes a value with `depth` levels of members. */
	describe(v: Value, depth = 1): DebugValue {
		const simple = primitive('', v);
		if (simple) {
			const { name: _name, ...rest } = simple;
			return Object.freeze({ ...rest, typeName: typeNameOf(v) });
		}
		const data: unknown = 'v' in v ? v.v : null;
		if (v.vt === 9) {
			if (data === null) return Object.freeze({ ...OPAQUE, typeName: 'Nothing' });
			return data instanceof ClassInstance ? this.instance(data, depth) : OPAQUE;
		}
		if (data instanceof VbaArray) {
			// The elements may stand for a caller's variables: values() reads those.
			const values = data.values();
			return this.container(
				{ vt: 8192 + data.elemVt, typeName: typeNameOf(v) },
				values.length,
				depth,
				(i) => `(${indices(data, i).join(', ')})`,
				(i) => values[i] as Value,
			);
		}
		if (data instanceof Udt) {
			return this.container(
				{ vt: 36, typeName: data.type.name },
				data.type.fields.length,
				depth,
				(i) => (data.type.fields[i] as { name: string }).name,
				(i) => data.values[i] as Value,
			);
		}
		return OPAQUE;
	}

	private instance(o: ClassInstance, depth: number): DebugValue {
		const { name } = o.cls.options;
		const fields = this.classes.get(name.toLowerCase());
		if (!fields) return OPAQUE;
		return this.container(
			{ vt: 9, typeName: name },
			fields.length,
			depth,
			(i) => (fields[i] as DebugField).name,
			(i) => read(o, fields[i] as DebugField, this.adapter),
		);
	}

	private container(
		head: { vt: number; typeName: string },
		count: number,
		depth: number,
		name: (i: number) => string,
		value: (i: number) => Value,
	): DebugValue {
		if (depth === 0) return Object.freeze({ ...head, value: null });
		const members: DebugMember[] = [];
		for (let i = 0; i < Math.min(count, LIMITS.members); i++)
			members.push(Object.freeze({ name: name(i), ...this.describe(value(i), depth - 1) }));
		return Object.freeze({
			...head,
			value: null,
			members: Object.freeze(members),
			...(count > LIMITS.members ? { membersTruncated: true as const } : {}),
		});
	}
}
