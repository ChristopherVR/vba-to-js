// Result types of library functions the catalogue declares as Variant but that return a known
// type for the arguments they get (`Len(s)` is a Long, `Mid(s, 2)` a String when `s` is one), so
// the translator can use native operators on them. A Null argument is the exception VBA has, so
// only String-typed arguments refine the string functions.
import { scalarType, type ScalarTypeName, type StaticType } from 'vba-interpreter/semantic';

/** Functions whose result has this type whatever the argument. */
const FIXED: Readonly<Record<string, ScalarTypeName>> = {
	len: 'Long',
	lenb: 'Long',
	instr: 'Long',
	instrb: 'Long',
	instrrev: 'Long',
	strcomp: 'Integer',
	asc: 'Integer',
	ascw: 'Integer',
	ascb: 'Integer',
	isarray: 'Boolean',
	isdate: 'Boolean',
	isempty: 'Boolean',
	iserror: 'Boolean',
	ismissing: 'Boolean',
	isnull: 'Boolean',
	isnumeric: 'Boolean',
	isobject: 'Boolean',
	typename: 'String',
	vartype: 'Integer',
	val: 'Double',
	sqr: 'Double',
	sin: 'Double',
	cos: 'Double',
	tan: 'Double',
	atn: 'Double',
	exp: 'Double',
	log: 'Double',
	rnd: 'Single',
	timer: 'Single',
	rgb: 'Long',
	qbcolor: 'Long',
	now: 'Date',
	date: 'Date',
	time: 'Date',
	dateserial: 'Date',
	timeserial: 'Date',
	dateadd: 'Date',
	year: 'Integer',
	month: 'Integer',
	day: 'Integer',
	hour: 'Integer',
	minute: 'Integer',
	second: 'Integer',
	weekday: 'Integer',
	replace: 'String',
	strreverse: 'String',
	weekdayname: 'String',
	monthname: 'String',
};

/** String functions: a String argument gives a String result. */
const STRING_OF_STRING = new Set([
	'left',
	'right',
	'mid',
	'trim',
	'ltrim',
	'rtrim',
	'lcase',
	'ucase',
	'leftb',
	'rightb',
	'midb',
	'strconv',
	'format',
	'space',
	'string',
	'chr',
	'chrw',
	'hex',
	'oct',
	'str',
]);

/** Numeric functions whose result has the argument's numeric type. */
const SAME_NUMBER = new Set(['abs', 'int', 'fix']);

/** The refined result type of a library call, or undefined to keep Variant. */
export function libraryResultType(
	name: string,
	arg: StaticType | undefined,
): StaticType | undefined {
	const key = name.toLowerCase();
	const fixed = FIXED[key];
	if (fixed) return scalarType(fixed);
	if (arg?.kind !== 'scalar') return undefined;
	// A typed argument is never Null, so the String form's result is the function's.
	if (STRING_OF_STRING.has(key)) return scalarType('String');
	if (SAME_NUMBER.has(key) && arg.name !== 'String' && arg.name !== 'Date') return arg;
	return undefined;
}
