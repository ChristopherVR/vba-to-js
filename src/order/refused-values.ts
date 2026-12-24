// `Len(5)`: Excel does not compile a `Len` of a value whose type has no length of its own. It takes
// variables, elements and fields of any type but a whole array, and any other expression that is
// a String, a Variant or an object. `LSet` does not take a record for a String or a Variant.
import { forEachChild, type Expression, type Span, type Statement } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';
import { isPlace } from './declared-length';

export interface RefusedValue {
	readonly message: string;
	readonly module: string;
	readonly span: Span;
}

const VARIABLE_REQUIRED = "Variable required - can't assign to this expression";

/** The library functions that Excel declares with a type other than Variant and String. */
const TYPED: ReadonlySet<string> = new Set(
	(
		'CBool CByte CCur CDate CDbl CInt CLng CLngLng CLngPtr CSng Len LenB Asc AscB AscW Val InStr ' +
		'InStrB InStrRev StrComp UBound LBound Sqr Rnd Timer IsNull IsArray IsEmpty IsNumeric IsDate ' +
		'IsObject IsError IsMissing VarType RGB QBColor Sin Cos Tan Atn Exp Log VarPtr StrPtr ObjPtr ' +
		'FreeFile FileLen EOF LOF Loc Seek FileAttr GetAttr Shell MsgBox IMEStatus ' +
		'DDB FV IPmt IRR MIRR NPer NPV Pmt PPmt PV Rate SLN SYD'
	).split(' '),
);
/** Functions that give a number for a declared number, and a Variant for a Variant. */
const KEEPS: ReadonlySet<string> = new Set(['Abs', 'Int', 'Fix', 'Sgn']);

const ERROR_NUMBERS: ReadonlySet<string> = new Set(['number', 'helpcontext', 'lastdllerror']);
const isText = (bound: BoundProgram, e: Expression): boolean => {
	const type = bound.typeOf(e);
	return type.kind === 'scalar' && type.name === 'String';
};

const isNamed = (type: StaticType, name: string): boolean =>
	type.kind === 'object' && type.className?.toLowerCase() === name;

function refused(bound: BoundProgram, argument: Expression, depth = 0): boolean {
	let e = argument;
	while (e.kind === 'Paren' || (e.kind === 'Unary' && e.operator === '+'))
		e = e.kind === 'Paren' ? e.expression : e.operand;
	switch (e.kind) {
		case 'NumberLiteral':
		case 'DateLiteral':
		case 'BooleanLiteral':
		case 'NothingLiteral':
			return true;
		case 'Unary':
			// `-text` is a number.
			return bound.typeOf(e.operand).kind === 'scalar';
		case 'Binary':
			if (e.operator === '+' && isText(bound, e.left) && isText(bound, e.right)) return false;
			break;
		default:
	}
	const field = fieldType(bound, e);
	const type = field ?? bound.typeOf(e);
	if (type.kind === 'array') return true;
	const inv = e.kind === 'CallOrIndex' || e.kind === 'Name' ? bound.invocation(e) : undefined;
	if (inv?.kind === 'library') {
		const { entry, site } = inv;
		const given = site.params[0]?.expression;
		if (KEEPS.has(entry.name)) return !!given && bound.typeOf(given).kind === 'scalar';
		return TYPED.has(entry.name);
	}
	const b = bound.binding(e);
	if (b?.kind === 'libraryObject' && b.entry.name === 'Err') return true;
	if (b?.kind === 'errMember') return ERROR_NUMBERS.has(b.name.toLowerCase());
	// A constant without a type has that of its value.
	if (b?.kind === 'const' && type.kind === 'variant')
		return depth < 32 && refused(bound, b.symbol.value, depth + 1);
	// A Collection has no default member that needs no argument, and its Count is a number.
	if (isNamed(type, 'collection')) return true;
	if (e.kind === 'MemberAccess' && e.object && e.member.name.toLowerCase() === 'count')
		if (isNamed(bound.typeOf(e.object), 'collection')) return true;
	if (type.kind !== 'scalar' || type.name === 'String') return false;
	return field !== undefined || !isPlace(bound, e);
}

/** The type of the variable of a class that `object.Name` reads, as a property. */
function fieldType(bound: BoundProgram, e: Expression): StaticType | undefined {
	if (e.kind !== 'MemberAccess' || bound.binding(e)?.kind !== 'member') return undefined;
	const receiver = e.object ?? bound.withBlock(e)?.statement.object;
	const type = receiver && bound.typeOf(receiver);
	if (type?.kind !== 'object' || !type.classModule) return undefined;
	const name = e.member.name.toLowerCase();
	return bound
		.module(type.classModule)
		?.variables.find((v) => v.isPublic && v.name.toLowerCase() === name)?.type;
}

/** `LSet s = record`: a record goes only into another one. */
const refusedAlign = (bound: BoundProgram, n: Statement): Expression | undefined =>
	n.kind === 'LSet' && bound.typeOf(n.target).kind !== 'udt' && bound.typeOf(n.value).kind === 'udt'
		? n.value
		: undefined;

/** The arguments of `Len`, `LenB` and `LSet` that Excel refuses, which the binder let pass. */
export function refusedValues(bound: BoundProgram): RefusedValue[] {
	const out: RefusedValue[] = [];
	const known = new Set(bound.diagnostics.map((d) => `${d.module}:${d.span.start.offset}`));
	const report = (module: string, { span }: Expression, message: string): void => {
		if (!known.has(`${module}:${span.start.offset}`)) out.push({ module, span, message });
	};
	for (const proc of bound.procedures()) {
		const { module } = proc;
		if (module.basic) continue;
		const visit = (n: Expression | Statement): void => {
			const inv = n.kind === 'CallOrIndex' ? bound.invocation(n) : undefined;
			if (inv?.kind === 'library' && (inv.entry.name === 'Len' || inv.entry.name === 'LenB')) {
				const e = inv.site.params[0]?.expression;
				if (e && refused(bound, e)) report(module.name, e, VARIABLE_REQUIRED);
			}
			const record = refusedAlign(bound, n as Statement);
			if (record) report(module.name, record, 'Type mismatch');
			forEachChild(n, (child) => visit(child as Expression | Statement));
		};
		for (const s of proc.declaration.body) visit(s);
	}
	return out;
}
