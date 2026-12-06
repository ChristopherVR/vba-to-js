// Date literals in translated code: `#2003-01-02 10:30#` becomes `dateLit(2003, 1, 2, 10, 30, 0)`.
import { partsToSerial } from 'vba-interpreter/runtime';
import { VbDate } from './values';

/** A VBA date literal: the calendar date and time of day as a `VbDate`. */
export const dateLit = (
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
	second = 0,
): VbDate => new VbDate(partsToSerial(year, month, day, hour, minute, second));
