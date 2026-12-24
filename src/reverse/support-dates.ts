// The support module's texts of values in a program with dates. JavaScript's text of a Date is a
// moment in universal time, which a VBA Date does not hold, so a date met where a value is written
// as text is an error there and never a text TypeScript would not give.
import { JSON_PROCEDURES } from './support-json';
import type { SupportProcedure } from './support-procedure';
import { VALUE_PROCEDURES } from './support-values';

const BRANCH = '\tElseIf VarType(value) = vbBoolean Then';
const DATES = [
	'\tElseIf VarType(value) = vbDate Then',
	'\t\tErr.Raise 5, , "A Date has no text of its own here: write it with toLocaleString or its fields"',
];

const withDates = (p: SupportProcedure): SupportProcedure => ({
	...p,
	lines: p.lines.flatMap((l) => (l === BRANCH ? [...DATES, l] : [l])),
});

/** `ToText` and `JsonText` as they are written once a program makes a Date. */
export const FOR_DATES: Readonly<Record<string, SupportProcedure>> = Object.fromEntries(
	Object.entries({ ...VALUE_PROCEDURES, ...JSON_PROCEDURES })
		.filter(([name]) => name === 'ToText' || name === 'JsonText')
		.map(([name, p]) => [name, withDates(p)]),
);
