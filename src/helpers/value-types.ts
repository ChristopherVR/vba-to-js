// The values VBA has and JavaScript lacks: `Null`, dates, error values and the marks of an omitted or
// an Empty argument.
import { MISSING_CODE, toStr, vDate } from 'vba-interpreter/runtime';
import { session } from './session';

/** VBA's Variant: any value. Variant code is late bound, as it is in VBA. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Variant = any;
/**
 * VBA's `Object`: any object, members bound at run time. `VbObject<'ADODB.Recordset'>` says which
 * class of which library the VBA names.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type VbObject<_Class extends string = string> = any;

/** VBA's `Nothing`: the object reference to no object. */
export const Nothing: VbObject = null;
/** VBA's `Empty`: the value of a Variant never assigned. */
export const Empty: Variant = undefined;

/** VBA's `Null` (no valid data), distinct from `Nothing` and `Empty`. */
export class VbNull {
	static readonly instance = new VbNull();
	private constructor() {}
	toString(): string {
		return 'Null';
	}
}

/** The `Null` value. */
export const Null: Variant = VbNull.instance;

/** A VBA Date: an OLE date serial (days since 30 December 1899, time as the fraction). */
export class VbDate {
	constructor(readonly serial: number) {}
	/** The serial, so dates compare with `<` and `>`. */
	valueOf(): number {
		return this.serial;
	}
	/** The date as `CStr` writes it in the current regional settings. */
	toString(): string {
		return toStr(vDate(this.serial), session());
	}
}

/** The Date a variable starts with: 0, which is 30 December 1899 midnight. */
export const ZeroDate = new VbDate(0);

/** An Error value (`CVErr(n)`). */
export class VbErrorValue {
	constructor(readonly code: number) {}
	toString(): string {
		return `Error ${this.code}`;
	}
}

/** The default of an omitted Optional Variant with no explicit default. */
export const Missing = Object.freeze(new VbErrorValue(MISSING_CODE));

const passedEmpty = Symbol('VBA supplied Empty');

/** Keep an explicitly passed Empty from taking a JavaScript default parameter. */
export const optionalValue = (value: Variant): Variant =>
	value === undefined ? passedEmpty : value;

/** Restore the ordinary representation of Empty after parameter defaults have run. */
export const unwrapOptionalValue = (value: Variant): Variant =>
	value === passedEmpty ? undefined : value;
