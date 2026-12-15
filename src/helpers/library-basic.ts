// Plain Basic uses the same argument adapter as the VBA catalogue. Distinct
// keys allow both dialects to be called from a single translated procedure.
import { lib } from './library-adapter';
import type { RGB, DateSerial } from './library-other';
import type { InStr, Replace, StrComp } from './library-text';
import type { Integer } from './types';
import type { VbDate, Variant } from './values';

export const Basic = {
	RGB: lib<typeof RGB>('Basic.RGB'),
	Red: lib<(colorNumber: Variant) => Integer>('Basic.Red'),
	Green: lib<(color: Variant) => Integer>('Basic.Green'),
	Blue: lib<(color: Variant) => Integer>('Basic.Blue'),
	InStr: lib<typeof InStr>('Basic.InStr'),
	Replace: lib<typeof Replace>('Basic.Replace'),
	StrComp: lib<typeof StrComp>('Basic.StrComp'),
	DateSerial: lib<typeof DateSerial>('Basic.DateSerial'),
	CDateFromIso: lib<(text: Variant) => VbDate>('Basic.CDateFromIso'),
	CDateToIso: lib<(serial: Variant) => string>('Basic.CDateToIso'),
};

export const BasicText = { StrComp: lib<typeof StrComp>('Basic.StrComp', 1) };

// Small offsets fit Integer. A larger position must survive as a Long.
export const BasicVariant = { InStr: lib<typeof InStr>('Basic.InStr', 0, false, true) };
