// The size of a record as Office for 64 bits declares it: `LenB` of the fields as they lie in
// memory, `Len` without the gaps between them and with a fixed-length String counted in
// characters. A String, an object and a dynamic array are 8 bytes, a Variant is 24.
import type { ArrayBound, Expression } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType, UdtSymbol } from 'vba-interpreter/semantic';

interface Size {
	readonly bytes: number;
	readonly alignment: number;
}

const POINTER: Size = { bytes: 8, alignment: 8 };
const MAX_BYTES = 0x7fff_ffff;
const MAX_DEPTH = 128;
const SCALARS: Readonly<Record<number, number>> = {
	...{ 2: 2, 3: 4, 4: 4, 5: 8, 6: 8, 7: 8, 11: 2, 17: 1, 20: 8 },
};

const known = [new WeakMap<UdtSymbol, number | null>(), new WeakMap<UdtSymbol, number | null>()];

/** The bytes of a record, `padded` as in memory; undefined when a declaration does not tell. */
export function recordSize(
	bound: BoundProgram,
	udt: UdtSymbol,
	padded: boolean,
): number | undefined {
	const sizes = known[padded ? 1 : 0] as WeakMap<UdtSymbol, number | null>;
	let bytes = sizes.get(udt);
	if (bytes === undefined) {
		bytes = new Layout(bound, padded).record(udt, 0)?.bytes ?? null;
		sizes.set(udt, bytes);
	}
	return bytes ?? undefined;
}

class Layout {
	/** Nested declarations can name many fields. */
	private budget = 65_536;

	constructor(
		private readonly bound: BoundProgram,
		private readonly padded: boolean,
	) {}

	record(udt: UdtSymbol, depth: number): Size | null {
		if (depth > MAX_DEPTH) return null;
		let bytes = 0;
		let alignment = 1;
		for (const field of udt.fields) {
			const size = --this.budget < 0 ? null : this.field(field.type, field.bounds, depth);
			if (!size) return null;
			bytes = this.align(bytes, size.alignment) + size.bytes;
			alignment = Math.max(alignment, size.alignment);
			if (bytes > MAX_BYTES) return null;
		}
		return { bytes: this.align(bytes, alignment), alignment };
	}

	private align(bytes: number, unit: number): number {
		return this.padded ? Math.ceil(bytes / unit) * unit : bytes;
	}

	private field(
		type: StaticType,
		bounds: readonly ArrayBound[] | null,
		depth: number,
	): Size | null {
		switch (type.kind) {
			case 'variant':
				return { bytes: 24, alignment: 8 };
			case 'object':
				return POINTER;
			case 'udt':
				return this.record(type.udt, depth + 1);
			case 'array': {
				if (!bounds?.length) return POINTER;
				const element = this.field(type.element, null, depth);
				const count = this.elements(bounds);
				return element && count !== null
					? { bytes: element.bytes * count, alignment: element.alignment }
					: null;
			}
			case 'scalar': {
				if (type.vt !== 8) {
					const bytes = SCALARS[type.vt];
					return bytes === undefined ? null : { bytes, alignment: bytes };
				}
				if (!type.fixedLength) return POINTER;
				const width = constantOf(this.bound, type.fixedLength);
				return width === null ? null : { bytes: this.padded ? width * 2 : width, alignment: 1 };
			}
			default:
				return null;
		}
	}

	private elements(bounds: readonly ArrayBound[]): number | null {
		let count = 1;
		for (const { lower, upper } of bounds) {
			// Without `To`, Option Base says where the array starts.
			const from = lower ? constantOf(this.bound, lower) : this.base(upper);
			const to = constantOf(this.bound, upper);
			if (from === null || to === null) return null;
			count *= to - from + 1;
		}
		return count > 0 ? count : null;
	}

	private base(at: Expression): number | null {
		const module = this.bound.modules.find((m) =>
			m.udts.some((u) => u.fields.some((f) => f.bounds?.some((b) => b.upper === at))),
		);
		return module ? module.options.base : null;
	}
}

/** The whole number a constant expression gives, or null for one that is not that simple. */
export function constantOf(bound: BoundProgram, e: Expression, depth = 0): number | null {
	if (depth > 32) return null;
	const inner = (x: Expression): number | null => constantOf(bound, x, depth + 1);
	switch (e.kind) {
		case 'NumberLiteral':
			return Number.isInteger(e.value) ? e.value : null;
		case 'Paren':
			return inner(e.expression);
		case 'Unary': {
			const value = inner(e.operand);
			return e.operator === '-' && value !== null ? -value : null;
		}
		case 'Binary': {
			const a = inner(e.left);
			const b = inner(e.right);
			if (a === null || b === null) return null;
			return e.operator === '+'
				? a + b
				: e.operator === '-'
					? a - b
					: e.operator === '*'
						? a * b
						: null;
		}
		case 'Name':
		case 'MemberAccess': {
			const b = bound.binding(e);
			return b?.kind === 'const' ? inner(b.symbol.value) : null;
		}
		default:
			return null;
	}
}
