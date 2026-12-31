// VBA's maths, date, information, interaction, financial and file functions under their VBA
// names, each the runtime's implementation through `lib` (`library-adapter.ts`). `Date`, a
// JavaScript global, is `CurrentDate`; `Error` is `ErrorText`. The file functions work over the
// platform given to `configureHelpers` (error 445 without one).
import {
	MISSING_CODE,
	VbaRuntimeError,
	not,
	setCalendar,
	setDate,
	setTime,
	vLLng,
} from 'vba-interpreter/runtime';
import { progId } from '../bridge/library-classes';
import { arrayStore, isVbArray } from './array-store';
import { lib, VariantMath } from './library-adapter';
import { CDbl, InStr, Replace, StrComp } from './library-text';
import { session } from './session';
import type { Double, Integer, Long, Single } from './types';
import { VbErrorValue, fromValue, fromVariant, toValue, type VbDate, type Variant } from './values';

type V = Variant;
/** A library function of one Variant argument. */
export type F1 = (x: Variant) => Variant;

export const Abs = lib<F1>('Abs');
export const Atn = lib<(x: V) => Double>('Atn');
export const Cos = lib<(x: V) => Double>('Cos');
export const Exp = lib<(x: V) => Double>('Exp');
export const Fix = lib<F1>('Fix');
export const Int = lib<F1>('Int');
export const RGB = lib<(red: V, green: V, blue: V) => Long>('RGB');

/** Unlike bare intrinsics, qualified library calls receive an already rounded argument. */
function qualified({ Abs, Int, Fix }: { Abs: F1; Int: F1; Fix: F1 }) {
	const CCur = VariantMath.CCur;
	return { Abs, Int, Fix, CDbl, CCur, Math: { Abs }, Conversion: { Int, Fix, CDbl, CCur } };
}
export const VariantVBA = qualified(VariantMath);
export const Log = lib<(x: V) => Double>('Log');
export const Rnd = lib<(x?: V) => Single>('Rnd');
export const Randomize = lib<(seed?: V) => void>('Randomize');
export const Round = lib<(x: V, digits?: V) => V>('Round');
export const Sgn = lib<(x: V) => Integer>('Sgn');
export const Sin = lib<(x: V) => Double>('Sin');
export const Sqr = lib<(x: V) => Double>('Sqr');
export const Tan = lib<(x: V) => Double>('Tan');

export const CurrentDate = lib<() => VbDate>('Date');
export const Date$ = lib<() => string>('Date$');
/** `Date = d`: sets the date of the session's clock (never the machine's). */
export const SetDate = (d: V): void => {
	setDate(session(), toValue(d));
};
/** `Time = t`: sets the time of the session's clock. */
export const SetTime = (t: V): void => {
	setTime(session(), toValue(t));
};
export const Calendar = lib<() => Integer>('Calendar');
/** `Calendar = c`: `vbCalGreg` or `vbCalHijri`. */
export const SetCalendar = (c: V): void => {
	setCalendar(session(), toValue(c));
};
export const Now = lib<() => VbDate>('Now');
export const Time = lib<() => VbDate>('Time');
export const Time$ = lib<() => string>('Time$');
export const Timer = lib<() => Single>('Timer');
export const DateAdd = lib<(interval: V, n: V, date: V) => VbDate>('DateAdd');
export const DateDiff =
	lib<(interval: V, d1: V, d2: V, firstDay?: V, firstWeek?: V) => V>('DateDiff');
export const DatePart = lib<(interval: V, date: V, firstDay?: V, firstWeek?: V) => V>('DatePart');
export const DateSerial = lib<(year: V, month: V, day: V) => VbDate>('DateSerial');
const Strings = { InStr, Replace, StrComp };
export const VBA = {
	...qualified({ Abs, Int, Fix }),
	RGB,
	Information: { RGB },
	DateSerial,
	DateTime: { DateSerial },
	...Strings,
	Strings,
};
const textStrings = {
	InStr: lib<typeof InStr>('InStr', 1),
	Replace: lib<typeof Replace>('Replace', 1),
	StrComp: lib<typeof StrComp>('StrComp', 1),
};
export const VBAText = { ...textStrings, Strings: textStrings };
export const DateValue = lib<(date: V) => VbDate>('DateValue');
export const TimeSerial = lib<(hour: V, minute: V, second: V) => VbDate>('TimeSerial');
export const TimeValue = lib<(time: V) => VbDate>('TimeValue');
export const Day = lib<F1>('Day');
export const Month = lib<F1>('Month');
export const Year = lib<F1>('Year');
export const Hour = lib<F1>('Hour');
export const Minute = lib<F1>('Minute');
export const Second = lib<F1>('Second');
export const Weekday = lib<(date: V, firstDay?: V) => V>('Weekday');
export const WeekdayName = lib<(day: V, abbreviate?: V, firstDay?: V) => string>('WeekdayName');
export const MonthName = lib<(month: V, abbreviate?: V) => string>('MonthName');

export const IsArray = lib<(v: V) => boolean>('IsArray');
export const IsDate = lib<(v: V) => boolean>('IsDate');
export const IsEmpty = lib<(v: V) => boolean>('IsEmpty');
export const IsError = lib<(v: V) => boolean>('IsError');
export const IsNull = lib<(v: V) => boolean>('IsNull');
export const IsNumeric = lib<(v: V) => boolean>('IsNumeric');
export const IsObject = lib<(v: V) => boolean>('IsObject');
const runtimeTypeName = lib<(v: V) => string>('TypeName');
/** A native rest array represents VBA's zero-based ParamArray of Variant. */
export const TypeName = (v: V): string =>
	Array.isArray(v) && !isVbArray(v) ? 'Variant()' : runtimeTypeName(v);
export const VarType = lib<(v: V) => Integer>('VarType');
export const QBColor = lib<(color: V) => Long>('QBColor');

/** `IsMissing(x)`: an Optional parameter without a default that the caller left out. */
export const IsMissing = (v: V): boolean => v instanceof VbErrorValue && v.code === MISSING_CODE;

export const Choose = lib<(index: V, ...choices: V[]) => V>('Choose');
export const Switch = lib<(...pairs: V[]) => V>('Switch');
export const IIf = lib<(condition: V, whenTrue: V, whenFalse: V) => V>('IIf');
export const Partition = lib<(n: V, start: V, stop: V, interval: V) => V>('Partition');
export const Environ = lib<(e: V) => V>('Environ');
export const Environ$ = lib<(e: V) => string>('Environ$');
export const MsgBox =
	lib<(prompt: V, buttons?: V, title?: V, helpFile?: V, context?: V) => V>('MsgBox');
export const InputBox = lib<(prompt: V, title?: V, defaultText?: V, ...rest: V[]) => V>('InputBox');
/** `DoEvents`: synchronous code cannot let other work run, so it goes on (0 open forms). */
export const DoEvents = (): Integer => 0;
export const Command = lib<() => V>('Command');
export const Command$ = lib<() => string>('Command$');
export const Beep = lib<() => void>('Beep');
export const IMEStatus = lib<() => Integer>('IMEStatus');
/** `ObjPtr(o)`: an opaque number for the object, 0 for Nothing. */
export const ObjPtr = (o: V): V => {
	if (o === null) return fromValue(session().addresses.object(null));
	if (typeof o !== 'object') throw new VbaRuntimeError(424);
	return fromValue(vLLng(BigInt(session().addresses.of(o))));
};
/** `Not a` of an array variable: -1 for a dynamic array without storage. */
export const vbNotArray = (a: V): V => {
	const store = arrayStore(a);
	if (!store) throw new VbaRuntimeError(13);
	return fromVariant(not(session().addresses.array(store), true, session()));
};
export const Shell = lib<(path: V, style?: V) => V>('Shell');
export const SendKeys = lib<(keys: V, wait?: V) => void>('SendKeys');
export const AppActivate = lib<(title: V, wait?: V) => void>('AppActivate');
export const CreateObject = lib<(className: V, server?: V) => V>('CreateObject');
/** `New ADODB.Recordset`: an object of a class of a library, which the host makes. */
export const newObject = (className: string): V => CreateObject(progId(className));
export const GetObject = lib<(path?: V, className?: V) => V>('GetObject');
export const GetSetting = lib<(app: V, section: V, key: V, fallback?: V) => V>('GetSetting');
export const SaveSetting = lib<(app: V, section: V, key: V, setting: V) => void>('SaveSetting');
export const DeleteSetting = lib<(app: V, section?: V, key?: V) => void>('DeleteSetting');
export const GetAllSettings = lib<(app: V, section: V) => V>('GetAllSettings');

export const FV = lib<(...args: V[]) => Double>('FV');
export const PV = lib<(...args: V[]) => Double>('PV');
export const Pmt = lib<(...args: V[]) => Double>('Pmt');
export const IPmt = lib<(...args: V[]) => Double>('IPmt');
export const PPmt = lib<(...args: V[]) => Double>('PPmt');
export const NPer = lib<(...args: V[]) => Double>('NPer');
export const Rate = lib<(...args: V[]) => Double>('Rate');
export const NPV = lib<(...args: V[]) => Double>('NPV');
export const IRR = lib<(...args: V[]) => Double>('IRR');
export const MIRR = lib<(...args: V[]) => Double>('MIRR');
export const SLN = lib<(...args: V[]) => Double>('SLN');
export const SYD = lib<(...args: V[]) => Double>('SYD');
export const DDB = lib<(...args: V[]) => Double>('DDB');

export const CurDir = lib<(drive?: V) => V>('CurDir');
export const CurDir$ = lib<(drive?: V) => string>('CurDir$');
export const Dir = lib<(path?: V, attributes?: V) => V>('Dir');
export const Dir$ = lib<(path?: V, attributes?: V) => string>('Dir$');
export const EOF = lib<(n: V) => boolean>('EOF');
export const FileAttr = lib<(n: V, type?: V) => V>('FileAttr');
export const FileDateTime = lib<(path: V) => V>('FileDateTime');
export const FileLen = lib<(path: V) => V>('FileLen');
export const FreeFile = lib<(range?: V) => Integer>('FreeFile');
export const Loc = lib<(n: V) => V>('Loc');
export const LOF = lib<(n: V) => V>('LOF');
export const Seek = lib<(n: V) => V>('Seek');
export const GetAttr = lib<(path: V) => V>('GetAttr');
/** `Input(count, n)`: the next `count` characters of open file `n`. */
export const Input = lib<(count: V, n: V) => string>('Input');
export const Input$ = lib<(count: V, n: V) => string>('Input$');
/** InputB reads raw bytes and preserves a trailing odd byte. */
export const InputB = lib<(count: V, n: V) => string>('InputB');
export const InputB$ = lib<(count: V, n: V) => string>('InputB$');
/** Marks an explicit VBA file-number prefix for reverse translation. */
export function fileNumber<T>(value: T): T {
	return value;
}
/** `Reset`: closes every open file. */
export const Reset = lib<() => void>('Reset');
export const ChDir = lib<(path: V) => void>('ChDir');
export const ChDrive = lib<(drive: V) => void>('ChDrive');
export const FileCopy = lib<(source: V, destination: V) => void>('FileCopy');
export const Kill = lib<(path: V) => void>('Kill');
export const MkDir = lib<(path: V) => void>('MkDir');
export const RmDir = lib<(path: V) => void>('RmDir');
export const SetAttr = lib<(path: V, attributes: V) => void>('SetAttr');
