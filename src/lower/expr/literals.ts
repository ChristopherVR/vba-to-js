// Literals ([MS-VBAL] 3.3.2): Integer, Long and Double literals stay raw; the other typed
// literals (Currency, Single, LongLong, Date) are built as Values once, at their use.
import type { DateLiteral, NumberLiteral } from 'vba-interpreter/lang';
import { curFromNumber } from 'vba-interpreter/runtime';
import { OBJECT, scalarType, VARIANT } from 'vba-interpreter/semantic';
import { lit, rt, rtCall } from '../../ir/build';
import type { Lowered } from '../repr';

const STRING = scalarType('String');
const BOOLEAN = scalarType('Boolean');

export function numberLiteral(e: NumberLiteral): Lowered {
	switch (e.literalType) {
		case 'Integer':
			return { expr: lit(e.value), repr: { kind: 'raw', vt: 2 }, type: scalarType('Integer') };
		case 'Long':
			return { expr: lit(e.value), repr: { kind: 'raw', vt: 3 }, type: scalarType('Long') };
		case 'Double':
			return { expr: lit(e.value), repr: { kind: 'raw', vt: 5 }, type: scalarType('Double') };
		case 'Single':
			return value(rtCall('vSng', lit(e.value)), 4, 'Single');
		case 'Currency':
			// From the exact digits: `value` (a double) loses the last places of large amounts.
			return value(
				rtCall('vCur', lit(e.exact ? BigInt(e.exact.mantissa) : curFromNumber(e.value))),
				6,
				'Currency',
			);
		case 'LongLong':
			return value(rtCall('vLLng', lit(BigInt(e.bigValue ?? Math.trunc(e.value)))), 20, 'LongLong');
	}
}

export const dateLiteral = (e: DateLiteral): Lowered =>
	value(rtCall('vDate', lit(e.value)), 7, 'Date');

export const stringLiteral = (s: string): Lowered => ({
	expr: lit(s),
	repr: { kind: 'raw', vt: 8 },
	type: STRING,
});

export const booleanLiteral = (b: boolean): Lowered => ({
	expr: lit(b),
	repr: { kind: 'raw', vt: 11 },
	type: BOOLEAN,
});

export const constantValue = (member: 'E' | 'NUL' | 'NOTHING'): Lowered => ({
	expr: rt(member),
	repr: { kind: 'value', vt: member === 'NOTHING' ? 9 : 12 },
	type: member === 'NOTHING' ? OBJECT : VARIANT,
});

function value(expr: Lowered['expr'], vt: number, name: Parameters<typeof scalarType>[0]): Lowered {
	return { expr, repr: { kind: 'value', vt }, type: scalarType(name) };
}
