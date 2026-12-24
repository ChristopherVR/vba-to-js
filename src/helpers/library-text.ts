// VBA's string and conversion functions under their VBA names, each the runtime's implementation
// through `lib` (`library-adapter.ts`). `String`, a JavaScript global, is `StringOf`.
import { lenOfType } from 'vba-interpreter/runtime';
import type { Byte, Currency, Double, Integer, Long, Single } from './types';
import { lib } from './library-adapter';
import { fromValue, type VbDate, type Variant } from './values';

type V = Variant;

export const Asc = lib<(s: V) => Integer>('Asc');
export const AscB = lib<(s: V) => Integer>('AscB');
export const AscW = lib<(s: V) => Integer>('AscW');
export const Chr = lib<(code: V) => V>('Chr');
export const Chr$ = lib<(code: V) => string>('Chr$');
export const ChrB = lib<(code: V) => V>('ChrB');
export const ChrB$ = lib<(code: V) => string>('ChrB$');
export const ChrW = lib<(code: V) => V>('ChrW');
export const ChrW$ = lib<(code: V) => string>('ChrW$');
export const Format = lib<(e: V, format?: V, firstDay?: V, firstWeek?: V) => V>('Format');
export const Format$ = lib<(e: V, format?: V, firstDay?: V, firstWeek?: V) => string>('Format$');
export const FormatCurrency =
	lib<(e: V, digits?: V, lead?: V, parens?: V, group?: V) => V>('FormatCurrency');
export const FormatNumber =
	lib<(e: V, digits?: V, lead?: V, parens?: V, group?: V) => V>('FormatNumber');
export const FormatPercent =
	lib<(e: V, digits?: V, lead?: V, parens?: V, group?: V) => V>('FormatPercent');
export const FormatDateTime = lib<(e: V, namedFormat?: V) => V>('FormatDateTime');
export const InStr = lib<(...args: V[]) => V>('InStr');
export const InStrB = lib<(...args: V[]) => V>('InStrB');
export const InStrRev = lib<(check: V, match: V, start?: V, compare?: V) => V>('InStrRev');
export const Join = lib<(source: V, delimiter?: V) => V>('Join');
export const LCase = lib<(s: V) => V>('LCase');
export const LCase$ = lib<(s: V) => string>('LCase$');
export const UCase = lib<(s: V) => V>('UCase');
export const UCase$ = lib<(s: V) => string>('UCase$');
export const Left = lib<(s: V, length: V) => V>('Left');
export const Left$ = lib<(s: V, length: V) => string>('Left$');
export const LeftB = lib<(s: V, length: V) => V>('LeftB');
export const LeftB$ = lib<(s: V, length: V) => string>('LeftB$');
export const Right = lib<(s: V, length: V) => V>('Right');
export const Right$ = lib<(s: V, length: V) => string>('Right$');
export const RightB = lib<(s: V, length: V) => V>('RightB');
export const RightB$ = lib<(s: V, length: V) => string>('RightB$');
export const Mid = lib<(s: V, start: V, length?: V) => V>('Mid');
export const Mid$ = lib<(s: V, start: V, length?: V) => string>('Mid$');
export const MidB = lib<(s: V, start: V, length?: V) => V>('MidB');
export const MidB$ = lib<(s: V, start: V, length?: V) => string>('MidB$');
export const Len = lib<(e: V) => V>('Len');
export const LenB = lib<(e: V) => V>('LenB');
/**
 * `Len`/`LenB` on a declared non-String scalar returns the size of its type. The qualified name
 * and uncalled operand are carried for reversal; the value of the variable is not needed.
 */
export function declaredLength(
	_form: `${'' | 'VBA.' | 'Strings.' | 'VBA.Strings.'}${'Len' | 'LenB'}`,
	vt: number,
	_operand: () => unknown,
	/** The size of a record or a fixed-length String, which its declaration tells. */
	bytes?: number,
): Long {
	return bytes ?? (fromValue(lenOfType(vt)) as Long);
}

export const LTrim = lib<(s: V) => V>('LTrim');
export const LTrim$ = lib<(s: V) => string>('LTrim$');
export const RTrim = lib<(s: V) => V>('RTrim');
export const RTrim$ = lib<(s: V) => string>('RTrim$');
export const Trim = lib<(s: V) => V>('Trim');
export const Trim$ = lib<(s: V) => string>('Trim$');
export const Replace =
	lib<(e: V, find: V, by: V, start?: V, count?: V, compare?: V) => string>('Replace');
export const Space = lib<(n: V) => V>('Space');
export const Space$ = lib<(n: V) => string>('Space$');
export const Split = lib<(e: V, delimiter?: V, limit?: V, compare?: V) => V>('Split');
export const StrComp = lib<(a: V, b: V, compare?: V) => V>('StrComp');
export const StrConv = lib<(s: V, conversion: V, lcid?: V) => V>('StrConv');
export const StringOf = lib<(n: V, character: V) => V>('String');
export const String$ = lib<(n: V, character: V) => string>('String$');
export const StrReverse = lib<(s: V) => string>('StrReverse');
export const Filter = lib<(source: V, match: V, include?: V, compare?: V) => V>('Filter');
export const Str = lib<(n: V) => V>('Str');
export const Str$ = lib<(n: V) => string>('Str$');
export const Val = lib<(s: V) => Double>('Val');
export const Hex = lib<(n: V) => V>('Hex');
export const Hex$ = lib<(n: V) => string>('Hex$');
export const Oct = lib<(n: V) => V>('Oct');
export const Oct$ = lib<(n: V) => string>('Oct$');

export const CBool = lib<(v: V) => boolean>('CBool');
export const CByte = lib<(v: V) => Byte>('CByte');
export const CCur = lib<(v: V) => Currency>('CCur');
export const CDate = lib<(v: V) => VbDate>('CDate');
/** CDate when the VBA binder knows the operand is not a Variant. */
export const typedCDate = lib<(v: V) => VbDate>('CDate', 0, true);
export const CVDate = lib<(v: V) => V>('CVDate');
export const CDbl = lib<(v: V) => Double>('CDbl');
export const CDec = lib<(v: V) => V>('CDec');
export const CInt = lib<(v: V) => Integer>('CInt');
export const CLng = lib<(v: V) => Long>('CLng');
export const CLngLng = lib<(v: V) => Long>('CLngLng');
export const CLngPtr = lib<(v: V) => Long>('CLngPtr');
export const CSng = lib<(v: V) => Single>('CSng');
export const CStr = lib<(v: V) => string>('CStr');
export const CVar = lib<(v: V) => V>('CVar');
export const CVErr = lib<(v: V) => V>('CVErr');
