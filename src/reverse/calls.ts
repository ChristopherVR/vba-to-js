// Calls on the way back. A call of a helper is the VBA it stands for: an operator helper is the
// operator (`vbAdd(a, b)` is `a + b`, `Concat(a, b, c)` is `a & b & c`), a late-bound helper the
// member access (`vbCall(o, 'Area')` is `o.Area`), an implicit conversion (`asLong(x)`) or a
// value-semantics `copy(x)` is just `x`, `dateLit(2024, 1, 2)` is `#1/2/2024#`. Other calls keep
// their shape, with VBA's empty argument slots for `undefined`.
import type * as B from '@babel/types';
import { isReceiver } from './desugar/calls';
import { parseExpression } from 'vba-interpreter/lang';
import {
	CONVERSION_OF_TYPE,
	LIBRARY_OF_TS,
	OPERATOR_OF_HELPER,
	isImplicitConversion,
	vbaMember,
} from '../bridge/names';
import { vbaIdentifier } from './own-names';
import { isCellAddress, vbaName, vbaNameProblem } from '../bridge/vba-names';
import { isLibraryProcedure } from '../front/library';
import { declaredLengthCall } from './declared-length';
import { boundArguments, variantInvocation } from './function-shape';
import type { ExpressionWriter } from './expressions';
import { packedArguments } from './packed-rest';
import { refusedGlobal } from './substitutes/refusals';
import { PREC, atom, binaryOut, dateOut, unaryOut, wrap, type Out } from './syntax';
import { isObject, parametersOf, handedOver, undefinedArgument } from './object-arguments';
import { isStructured } from './shapes';
import { heldArray, typeNamed, type VbaType } from './types';
import { isConstant } from './variables';

const lower = (s: string): string => s.toLowerCase();

/** Library functions whose result is a String (besides the `$` forms). */
const STRING_FUNCTIONS = new Set(
	(
		'Left Right Mid UCase LCase Trim LTrim RTrim Format FormatNumber FormatCurrency FormatPercent ' +
		'FormatDateTime CStr Chr ChrW Space StringOf Replace Join Hex Oct Str StrConv StrReverse ' +
		'MonthName WeekdayName TypeName ErrorText Concat'
	).split(' '),
);
const CONVERSION_RESULT = new Map(Object.entries(CONVERSION_OF_TYPE).map(([t, f]) => [f, t]));
const COMPARISONS = new Set(['=', '<>', '<', '<=', '>', '>=', 'Like', 'Is']);
/** Types whose variables Len measures as text. */
const UNSIZED = new Set(['String', 'Variant', 'Object']);
/** Helpers that say only how long their first argument lives. */
const HOLDS = new Set(['escapeReference', 'heldObject', 'heldOperand', 'slotRef']);
/** Helpers that stand for their first argument. */
const TRANSPARENT = new Set([
	...HOLDS,
	'predeclared',
	'defaultForm',
	'copy',
	'copyArray',
	'copyRecord',
	'textRef',
	'typedRef',
	'lentRef',
	'convertedRef',
	'vbReceiver',
	'asObject',
	'nullTextRef',
	'asByteArray',
	'asArray',
	'arrayRef',
	'lateRef',
	'passedOn',
	'basicValue',
	'basicRef',
	'isTrue',
	'each',
	'eachOf',
	'lockedRef',
	'loopBound',
	'hookEvents',
	'setReference',
	'asNumericVariant',
	'nativeVariant',
	'hostNumber',
	'variantResult',
	'roundSingle',
]);

/** Helpers that give an object back once it is known not to be Nothing. */
const TESTS = new Set(['vbReceiver', 'vbRequireObject']);

export class CallWriter {
	constructor(private readonly x: ExpressionWriter) {}

	private get ctx() {
		return this.x.ctx;
	}

	/** The test of `Err.resumeTest(() => test)`, what a condition is under On Error Resume Next. */
	resumedTest(e: B.Expression, helper = 'resumeTest'): B.Expression | null {
		if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
		const { object, property } = e.callee;
		if (this.helperName(object) !== 'Err' || property.type !== 'Identifier') return null;
		const [test] = e.arguments;
		return property.name === helper &&
			test?.type === 'ArrowFunctionExpression' &&
			test.params.length === 0 &&
			test.body.type !== 'BlockStatement'
			? test.body
			: null;
	}

	/** The helper a callee names (`vbAdd`), or null when it is not a helpers import. */
	helperName(callee: B.Node): string | null {
		return callee.type === 'Identifier' ? (this.ctx.helpers.get(callee.name) ?? null) : null;
	}

	/** Aliased VBA library calls must not rebind to the project name that caused the alias. */
	helperTarget(local: string, helper: string): string {
		if (helper === 'VariantVBA' || helper === 'VBAText') return 'VBA';
		const name = LIBRARY_OF_TS[helper] ?? helper;
		return local !== helper && isLibraryProcedure(name) ? 'VBA.' + name : name;
	}

	/**
	 * Arguments, with `undefined` as an empty slot and trailing empty slots dropped. In
	 * hand-written TypeScript, `undefined` for a parameter of `callee` that is not optional is
	 * passed as Empty (VBA cannot leave it out).
	 */
	args(
		list: readonly B.Node[],
		callee?: B.Node,
		preserveUndefined = false,
		/** The parameters, where the callee does not name what is called: those of a constructor. */
		given?: readonly B.Node[],
	): string {
		const spread = list[0];
		if (
			list.length === 1 &&
			spread?.type === 'SpreadElement' &&
			spread.argument.type === 'CallExpression'
		) {
			const helper = this.helperName(spread.argument.callee);
			if (helper === 'boundArgs') {
				const actual = boundArguments(spread.argument, (id) => this.helperName(id) === 'namedArg');
				if (!actual) return this.x.unsupported(spread, 'Expected bound argument expressions').text;
				return this.args(actual, callee, preserveUndefined);
			}
			const [names, ...args] = spread.argument.arguments;
			if (
				helper === 'orderedArgs' &&
				names?.type === 'ArrayExpression' &&
				names.elements.every((n) => n?.type === 'StringLiteral')
			)
				return this.args(args, callee, preserveUndefined);
		}
		const packed = callee && this.ctx.handwritten ? packedArguments(this.x, callee, list) : null;
		if (packed !== null) return packed;
		const helper = callee && this.helperName(callee);
		const late = helper === 'vbCall' || helper === 'vbInvoke';
		const argument = (arg: B.Expression) => {
			const text = this.x.text(arg);
			return late &&
				arg.type === 'CallExpression' &&
				arg.arguments.length === 1 &&
				this.helperName(arg.callee) === 'copyArray'
				? `(${text})`
				: text;
		};
		const byHand = this.ctx.handwritten;
		const params = given ?? (callee && byHand ? parametersOf(this.x, callee) : null);
		const missing = undefinedArgument(this.x, callee, params);
		const texts = list.flatMap((a, i) => {
			if (a.type === 'CallExpression' && this.helperName(a.callee) === 'namedArg') {
				const [name, value] = a.arguments;
				if (
					a.arguments.length !== 2 ||
					!value ||
					value.type === 'SpreadElement' ||
					value.type === 'ArgumentPlaceholder'
				)
					return [this.x.unsupported(a, 'namedArg needs a name and a value').text];
				return [`${this.memberName(a, name)}:=${argument(value)}`];
			}
			if (a.type === 'Identifier' && a.name === 'undefined' && !preserveUndefined)
				return [missing(i)];
			if (a.type === 'Identifier' && this.ctx.helpers.get(a.name) === 'Missing') return [''];
			if (a.type === 'SpreadElement') return this.x.sub.spread.argument(a);
			const text = handedOver(this.x, a as B.Expression, argument(a as B.Expression), callee, params, i);
			const isForObject = byHand && isObject(this.x, params?.[i]);
			return [isForObject ? this.x.asObject(a, atom(text)).text : text];
		});
		while (texts.length > 0 && texts.at(-1) === '') texts.pop();
		return texts.join(', ');
	}

	/** `name(args)`, or `name` alone when there are none. */
	private applied(target: string, args: readonly B.Node[], callee?: B.Node): Out {
		const list = this.args(args, callee);
		// Inside a Function, its bare name is the result: a recursive call keeps its parentheses.
		// A Property Let or Set has no result: the name reads the property there.
		const { kind, name } = this.x.proc;
		const recursive =
			lower(target) === lower(name) && kind !== 'Property Let' && kind !== 'Property Set';
		// `x = Array` is a syntax error in VBA, unlike a call of any other function.
		const isBare = list === '' && !recursive && target !== 'Array';
		return atom(isBare ? target : `${target}(${list})`);
	}

	call(e: B.CallExpression): Out {
		const callee = e.callee;
		const helper = this.helperName(callee);
		if (helper) return this.helperCall(helper, e);
		e = this.x.sub.inside.call(e);
		const substituted = this.x.sub.lent.call(e) ?? this.x.sub.call(e);
		if (substituted) return substituted;
		const unknown = this.x.sub.library.unknown(e);
		if (unknown) return this.x.unsupported(e, unknown);
		if (
			callee.type === 'MemberExpression' &&
			!callee.computed &&
			callee.property.type === 'Identifier'
		) {
			const prop = callee.property.name;
			if (callee.object.type === 'Identifier') {
				const library = this.helperName(callee.object);
				if (
					(library === 'Basic' &&
						[
							'RGB',
							'Red',
							'Green',
							'Blue',
							'InStr',
							'Replace',
							'StrComp',
							'DateSerial',
							'CDateToIso',
							'CDateFromIso',
						].includes(prop)) ||
					(library === 'BasicText' && prop === 'StrComp') ||
					(library === 'BasicVariant' && prop === 'InStr')
				) {
					const support = library === 'BasicText' ? 'BasicTextStrComp' : 'Basic' + prop;
					const target = this.ctx.basic ? prop : this.ctx.generated.support.call(support);
					return this.applied(target, e.arguments);
				}
				if (
					library === 'VbaFiles' &&
					(prop === 'Len' || prop === 'LenB') &&
					e.arguments.length === 2 &&
					e.arguments[1]?.type === 'ArrayExpression'
				) {
					return this.applied(prop, e.arguments.slice(0, 1));
				}
				if (library === 'Err' && (prop === 'resumeTest' || prop === 'resumeSubject')) {
					const test = this.resumedTest(e, prop);
					if (test) return this.x.write(test);
				}
				if (library === 'Text' || library === 'VariantMath') return this.applied(prop, e.arguments);
			}
			const accessor = /^get_(.+)$/.exec(prop);
			if (accessor) {
				const object = this.qualifier(callee.object);
				const property = (object === '' ? vbaIdentifier : vbaMember)(
					this.ctx.interfaceMember(accessor[1] as string, object === ''),
				);
				return this.applied(`${object}${property}`, e.arguments);
			}
		}
		if (
			callee.type === 'Identifier' &&
			/^get_./.test(callee.name) &&
			!this.ctx.helpers.has(callee.name)
		) {
			return this.applied(this.x.name(callee.name.slice(4)), e.arguments);
		}
		if (callee.type === 'V8IntrinsicIdentifier')
			return this.x.unsupported(e, 'Intrinsics have no VBA equivalent');
		return this.applied(wrap(this.x.write(callee), PREC.atom), e.arguments, callee);
	}

	private helperCall(name: string, e: B.CallExpression): Out {
		const args = e.arguments as B.Expression[];
		const arg = (i: number): Out =>
			args[i] ? this.x.write(args[i] as B.Expression) : atom('Empty');
		const op = OPERATOR_OF_HELPER[name];
		if (op) {
			if (args.length < 2) return arg(0);
			// Recover operand types and comparison mode from the VBA declarations and module.
			const mode = args[2];
			const numericMode =
				op !== '&' &&
				args.length === 3 &&
				mode?.type === 'StringLiteral' &&
				['variant', 'typed', 'strict', 'object', 'value', 'date'].includes(mode.value);
			const operands = COMPARISONS.has(op) || numericMode ? args.slice(0, 2) : args;
			return operands.slice(1).reduce((acc, _, i) => binaryOut(op, acc, arg(i + 1)), arg(0));
		}
		if (name === 'vbNeg') return unaryOut('-', arg(0));
		if (name === 'vbNotArray') return unaryOut('Not', arg(0));
		if (name === 'vbNot') return unaryOut('Not', arg(0));
		if (isImplicitConversion(name) || TRANSPARENT.has(name)) {
			return name === 'hookEvents' ? arg(2) : arg(0);
		}
		if (name === 'withSubject' && args.length >= 2) return arg(1);
		switch (name) {
			case 'Erl':
				return atom('Erl');
			case 'withArrayRefs':
			case 'unlent':
			case 'variantCall': {
				const invoke = variantInvocation(e);
				if (invoke) return this.x.write(invoke);
				return this.x.unsupported(e, `${name} needs a parameterless call wrapper`);
			}
			case 'caseRangeMatches':
				if (args.length !== 2)
					return this.x.unsupported(e, 'caseRangeMatches needs both range comparisons');
				return binaryOut('And', arg(0), arg(1));
			case 'vbTypeOfObject':
				if (args.length !== 1 && (args.length !== 2 || args[1]?.type !== 'BooleanLiteral'))
					return this.x.unsupported(e, 'vbTypeOfObject needs a value and an optional record flag');
				return { text: `TypeOf ${wrap(arg(0), PREC.compare + 1)} Is Object`, prec: PREC.compare };
			case 'vbTypeOfNamed':
			case 'vbTypeOfProject': {
				const typeName = args[1]?.type === 'StringLiteral' ? args[1].value.split('.') : [];
				const project = name === 'vbTypeOfProject';
				if (
					args.length !== (project ? 3 : 2) ||
					(project && args[2]?.type !== 'ArrayExpression') ||
					!typeName.length ||
					typeName.some(vbaNameProblem)
				)
					return this.x.unsupported(e, `${name} needs a value and a literal VBA type name`);
				const type = typeName.map((part, i) => vbaName(part, i > 0)).join('.');
				return { text: `TypeOf ${wrap(arg(0), PREC.compare + 1)} Is ${type}`, prec: PREC.compare };
			}
			case 'newObject': {
				const parts = args[0]?.type === 'StringLiteral' ? args[0].value.split('.') : [];
				if (args.length !== 1 || !parts.length || parts.some(vbaNameProblem))
					return this.x.unsupported(e, 'newObject needs the literal name of a class');
				const cls = parts.map((part, i) => vbaName(part, i > 0)).join('.');
				return { text: `New ${cls}`, prec: PREC.new };
			}
			case 'typedCDate':
				return args.length === 1
					? this.applied('CDate', args)
					: this.x.unsupported(e, 'typedCDate needs one VBA operand');
			case 'declaredLength': {
				const shape = declaredLengthCall(e);
				return shape
					? this.applied(shape.form, [shape.operand])
					: this.x.unsupported(e, 'declaredLength needs a Len form, type code and operand');
			}
			case 'loadedForms':
				return atom('UserForms');
			case 'Len':
			case 'LenB': {
				// Of a number held in a variable, `declaredLength` is the size of its type.
				let [value] = args;
				if (
					value?.type === 'CallExpression' &&
					this.helperName(value.callee) === 'asNumericVariant'
				)
					value = value.arguments[0] as B.Expression;
				const kind = args.length === 1 && value ? this.x.kindOf(value) : null;
				const sized = !!kind && !kind.array && !kind.object && !UNSIZED.has(kind.name);
				const text = sized && !this.ctx.handwritten ? arg(0).text : '';
				return /^\w+$/.test(text) ? atom(`${name}((${text}))`) : this.applied(name, args);
			}
			case 'vbRequireObject':
				return args.length === 1
					? arg(0)
					: this.x.unsupported(e, 'vbRequireObject needs one object receiver');
			case 'vbCall':
				return this.lateBoundCall(e);
			case 'vbMember':
				return atom(this.lateMember(e));
			case 'vbIndex':
			case 'refIndex':
			case 'nullText':
			case 'nullVariant':
				// An element has its indices, as in `refItem`.
				return args.length === 1 ? arg(0) : this.indexed(args);
			case 'refItem':
			case 'keptItem':
			case 'refMidItem':
				return this.indexed(args);
			case 'refProp':
				// A field of the module itself may be private, which `Me.x` cannot reach.
				if (args[0]?.type === 'ThisExpression' && args[1]?.type === 'StringLiteral')
					return this.x.members.own(args[1].value);
				return atom(
					`${args[0] ? this.qualifier(args[0]) : 'Empty.'}${this.memberName(e, args[1])}`,
				);
			case 'refTo': {
				const get = args[0];
				if (get?.type === 'ArrowFunctionExpression' && get.body.type !== 'BlockStatement')
					return this.x.write(get.body);
				return this.x.unsupported(e, 'refTo needs a getter arrow function');
			}
			case 'ref': {
				// The value of the module's own field (`Me.x`): `x` alone would pass the variable.
				const [value] = args;
				const field =
					!this.ctx.handwritten &&
					value?.type === 'MemberExpression' &&
					value.object.type === 'ThisExpression' &&
					value.property.type === 'Identifier' &&
					this.ctx.info.cls?.members.get(lower(value.property.name))?.kind === 'field';
				return field ? atom(`(${arg(0).text})`) : arg(0);
			}
			// Only the operand is VBA's: the rest says where its text is.
			case 'StrPtr':
				return this.applied('StrPtr', args.slice(0, 1));
			case 'InputBoxText':
				return this.applied('InputBox', args);
			case 'AddressOf':
				return args[0]?.type === 'Identifier'
					? atom(`AddressOf ${this.x.name(args[0].name)}`)
					: atom(`AddressOf ${arg(0).text}`);
			case 'replaceLocal':
				return args.length === 2 && args[0]?.type === 'Identifier'
					? arg(1)
					: this.x.unsupported(e, 'replaceLocal needs a local and its replacement');
			case 'asFixedString':
			case 'fixedStringRef':
				return args.length === 2 && args[1] && isConstant(args[1], this.x)
					? arg(0)
					: this.x.unsupported(e, `${name} needs a value and a fixed width`);
			case 'onBranch':
				return this.applied('CLng', args);
			case 'fileNumber':
				return atom(`#${arg(0).text}`);
			case 'copyArgument':
			case 'refCopy':
				return atom(`(${arg(0).text})`);
			case 'intrinsicCCur':
			case 'intrinsicCDbl':
				if (args.length !== 1) return this.x.unsupported(e, `${name} needs one operand`);
				return this.applied(name === 'intrinsicCCur' ? 'CCur' : 'CDbl', args);
			case 'finishCurrency':
			case 'doubleOperand':
			case 'finishDouble':
			case 'negateDouble':
				if (args.length !== 1) return this.x.unsupported(e, `${name} needs one operand`);
				return name === 'negateDouble' ? unaryOut('-', arg(0)) : arg(0);
			case 'extendedDouble': {
				const op = args[1];
				if (
					args.length !== 3 ||
					op?.type !== 'StringLiteral' ||
					!['+', '-', '*', '/'].includes(op.value)
				)
					return this.x.unsupported(
						e,
						'extendedDouble needs two operands and a supported arithmetic operator',
					);
				return binaryOut(op.value, arg(0), arg(2));
			}
			case 'intrinsicDouble': {
				const fn = args[0];
				if (
					args.length !== 2 ||
					fn?.type !== 'StringLiteral' ||
					!['Abs', 'Int', 'Fix'].includes(fn.value)
				)
					return this.x.unsupported(e, 'intrinsicDouble needs an intrinsic name and one operand');
				return this.applied(fn.value, args.slice(1));
			}
			case 'foldedDouble': {
				const numeric = (a: B.Expression | undefined) =>
					a?.type === 'NumericLiteral' ||
					(a?.type === 'UnaryExpression' &&
						a.operator === '-' &&
						a.argument.type === 'NumericLiteral');
				if (
					args.length !== 3 ||
					(args[1]?.type !== 'NullLiteral' && !numeric(args[1])) ||
					!numeric(args[2])
				)
					return this.x.unsupported(
						e,
						'foldedDouble needs a formula and literal rounding metadata',
					);
				return arg(0);
			}
			case 'numericLiteral': {
				const [value, spelling, mantissa] = args;
				if ((args.length !== 2 && args.length !== 3) || spelling?.type !== 'StringLiteral')
					return this.x.unsupported(e, 'numericLiteral takes a number and its VBA spelling');
				const parsed = parseExpression(spelling.value);
				const literal = parsed.expression;
				if (
					parsed.diagnostics.length !== 0 ||
					literal.kind !== 'NumberLiteral' ||
					literal.text !== spelling.value
				)
					return this.x.unsupported(e, 'numericLiteral spelling must be a single valid VBA number');
				if (
					mantissa &&
					(mantissa.type !== 'StringLiteral' ||
						mantissa.value !== (literal.exact?.mantissa ?? literal.bigValue))
				)
					return this.x.unsupported(e, 'The exact mantissa and VBA literal disagree');
				const actual =
					value?.type === 'NumericLiteral'
						? value.value
						: value?.type === 'UnaryExpression' &&
							  value.operator === '-' &&
							  value.argument.type === 'NumericLiteral'
							? -value.argument.value
							: undefined;
				// A user can edit generated TypeScript: do not restore a stale value.
				return Object.is(literal.value, actual) ? atom(literal.text) : arg(0);
			}
			case 'dateLit': {
				const parts = args.map((a) => (a.type === 'NumericLiteral' ? a.value : Number.NaN));
				if (parts.some(Number.isNaN)) return this.x.unsupported(e, 'dateLit takes number literals');
				return dateOut(parts);
			}
			case 'ArrayOfBaseOne':
				return this.applied('Array', args);
			case 'VbaArrayOf':
				return this.applied('VBA.Array', args);
			case 'notTranslated':
			case 'newArray':
			case 'redimmed':
			case 'redimmedLike':
				return this.x.unsupported(e, `${name} is only read as a statement or declaration`);
			default:
				return this.applied(
					this.helperTarget(e.callee.type === 'Identifier' ? e.callee.name : name, name),
					args,
				);
		}
	}

	/** A helper's explicit receiver may be the temporary introduced for a With block. */
	lateMember(e: B.CallExpression): string {
		const [receiver, method] = e.arguments;
		if (receiver?.type === 'Identifier' && this.ctx.hosts.has(receiver.name))
			return this.cellName(this.memberName(e, method));
		const prefix = this.isWithSubject(receiver)
			? ''
			: wrap(receiver ? this.x.write(receiver) : atom('Empty'), PREC.atom);
		return `${prefix}.${this.cellName(this.memberName(e, method))}`;
	}

	/** `[C1]`, which a sheet evaluates: a cell is no member by its bare name. */
	private cellName(name: string): string {
		const cell = isCellAddress(name) && !this.ctx.handwritten;
		const declared = [...this.ctx.program.classes.values()].some((c) =>
			c.members.has(name.toLowerCase()),
		);
		return cell && !declared ? `[${name}]` : name;
	}

	private lateBoundCall(e: B.CallExpression, indexed = false): Out {
		const args = e.arguments.slice(2);
		const target = this.lateMember(e);
		return indexed
			? atom(`${target}(${this.args(args, e.callee)})`)
			: this.applied(target, args, e.callee);
	}

	/** The temporary of the innermost With block: `x`, or the cell `x.value` of a record's. */
	isWithSubject(e: B.Node | undefined): boolean {
		const subject = this.x.proc.withs.at(-1);
		if (subject === undefined) return false;
		// `vbRequireObject(item).Drop()`, `vbReceiver(item).Drop()`: the subject, tested for Nothing.
		if (e?.type === 'CallExpression' && TESTS.has(this.helperName(e.callee) ?? ''))
			return this.isWithSubject(e.arguments[0]);
		if (e?.type === 'Identifier') return e.name === subject;
		return (
			e?.type === 'MemberExpression' &&
			!e.computed &&
			e.object.type === 'Identifier' &&
			e.property.type === 'Identifier' &&
			e.property.name === 'value' &&
			`${e.object.name}.value` === subject
		);
	}

	/** What stands before a property's name: nothing for `this`, `.` for a With block's subject. */
	qualifier(object: B.Expression | B.Super): string {
		if (object.type === 'Identifier' && this.ctx.hosts.has(object.name)) return '';
		if (object.type === 'ThisExpression') return '';
		if (this.isWithSubject(object)) return '.';
		return `${wrap(this.x.write(object), PREC.atom)}.`;
	}

	/**
	 * `!Key`: how a With block indexes its own subject, which VBA has no name for. Any other object
	 * is `named` when the original had `object!Key`.
	 */
	withKey(
		source: B.Node | undefined,
		indices: readonly B.Node[],
		named: string | null = null,
	): string | null {
		const [key] = indices;
		const inWith =
			source?.type === 'Identifier' && source.name === this.x.proc.withs.at(-1);
		return (inWith || named !== null) &&
			indices.length === 1 &&
			key?.type === 'StringLiteral' &&
			/^[^\]\r\n]+$/.test(key.value)
			? `${inWith ? '' : named}!${/^[a-z][a-z0-9_]*$/i.test(key.value) ? vbaMember(key.value) : `[${key.value}]`}`
			: null;
	}

	private indexed(args: readonly B.Node[]): Out {
		const [source, ...indices] = args;
		const key = this.withKey(source, indices);
		if (key !== null) return atom(key);
		// VBA reads o.Items(i) as one method call, not an index of the returned array.
		const target =
			source?.type === 'CallExpression' && this.helperName(source.callee) === 'vbCall'
				? this.lateBoundCall(source, true)
				: source
					? this.x.write(source)
					: atom('Empty');
		const text = wrap(target, PREC.atom);
		const gap = source ? this.x.gap(source, text) : '';
		return atom(`${text}${gap}(${this.args(indices)})`);
	}

	/** The member a late-bound helper names (a string literal), as a VBA member name. */
	memberName(e: B.Node, arg: B.Node | undefined): string {
		if (arg?.type !== 'StringLiteral') {
			this.x.unsupported(e, 'The member name must be a string literal');
			return '[_]';
		}
		return this.x.ctx.member(arg.value, arg);
	}

	/** A class of a hand-written program, which a variable can be named after: `const box = new Box()`. */
	private ownClass(ts: string): string | null {
		const own = this.ctx.imported.get(ts)?.name ?? ts;
		const found = this.ctx.handwritten && this.ctx.program.classes.get(own.toLowerCase());
		return found && found.name === own ? vbaIdentifier(own) : null;
	}

	/** `new Collection()`: `New Collection`. */
	newObject(e: B.NewExpression): Out {
		// (`Object.create(Box.prototype)`: an object whose constructor does not run.)
		if ((e as { bare?: boolean }).bare && e.callee.type === 'Identifier')
			return atom(`New ${e.callee.name}`);
		const refused = refusedGlobal(this.x, e.callee);
		if (refused) return this.x.unsupported(e, refused);
		const substituted =
			this.x.sub.collections.newObject(e) ??
			this.x.sub.support.newObject(e) ??
			this.x.sub.dates.newObject(e);
		if (substituted) return substituted;
		if (e.arguments.length > 0)
			this.x.unsupported(
				e,
				'VBA objects are created without arguments, and this class has no constructor that takes them: create it, then set its properties',
			);
		const name =
			e.callee.type === 'Identifier'
				? (this.ownClass(e.callee.name) ?? this.x.name(e.callee.name))
				: (this.namespacedClass(e.callee) ?? this.x.text(e.callee as B.Expression));
		// VBA has no `(New C).Member`: a function makes the object (desugar/calls.ts).
		if (isReceiver(e) && e.callee.type === 'Identifier' && /^\w+$/.test(name))
			return atom(
				this.ctx.generated.support.factory(
					this.ctx.imported.get(e.callee.name)?.name ?? e.callee.name,
					'',
					0,
					0,
				),
			);
		return { text: `New ${name}`, prec: PREC.new };
	}

	/** `K.K`: the class of a module imported whole, as its name is also a variable's. */
	private namespacedClass(callee: B.Node): string | undefined {
		if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier') return undefined;
		const module = this.x.ctx.namespaces.get(callee.object.name);
		const { property } = callee;
		if (!module || property.type !== 'Identifier' || property.name !== module) return undefined;
		return module;
	}

	/** The VBA type a call returns, when known. */
	resultType(e: B.CallExpression): VbaType | null {
		const t = this.returned(e);
		// The array a hand-written function gives is in a Variant.
		return t && this.ctx.handwritten ? heldArray(t) : t;
	}

	private returned(e: B.CallExpression): VbaType | null {
		const callee = e.callee;
		const helper = this.helperName(callee);
		if (helper) {
			const op = OPERATOR_OF_HELPER[helper];
			if (op === '&') return typeNamed('String');
			if (
				helper === 'vbTypeOfObject' ||
				helper === 'vbTypeOfNamed' ||
				helper === 'vbTypeOfProject' ||
				(op && COMPARISONS.has(op))
			)
				return typeNamed('Boolean');
			if (helper === 'declaredLength') return typeNamed('Long');
			if (helper === 'newObject') return { ...typeNamed('Object'), object: true };
			if (helper === 'asByteArray') return { ...typeNamed('Byte'), array: true, rank: 1 };
			if (helper === 'finishCurrency' || helper === 'intrinsicCCur') return typeNamed('Currency');
			if (helper === 'foldedDouble' || helper === 'finishDouble' || helper === 'intrinsicCDbl')
				return typeNamed('Double');
			if (helper === 'withSubject' && e.arguments[1]) return this.x.kindOf(e.arguments[1]);
			if ((HOLDS.has(helper) || helper === 'vbReceiver') && e.arguments[0])
				return this.x.kindOf(e.arguments[0]);
			if (helper === 'replaceLocal' && e.arguments[1]) return this.x.kindOf(e.arguments[1]);
			if (helper === 'asNumericVariant' || helper === 'variantCall' || helper === 'variantResult')
				return typeNamed('Variant');
			if (isImplicitConversion(helper)) return typeNamed(helper.slice(2));
			const converted = CONVERSION_RESULT.get(helper === 'typedCDate' ? 'CDate' : helper);
			if (converted) return typeNamed(converted);
			if (helper.endsWith('$') || STRING_FUNCTIONS.has(helper)) return typeNamed('String');
			if (helper === 'defaultForm' || helper === 'predeclared') {
				const [cls] = e.arguments;
				const name = cls?.type === 'MemberExpression' ? cls.property : cls;
				return {
					...typeNamed(name?.type === 'Identifier' ? name.name : 'Object'),
					object: true,
				};
			}
			if (helper === 'copy' && e.arguments[0]) return this.x.kindOf(e.arguments[0]);
			return null;
		}
		if (callee.type === 'Identifier') {
			const local = this.ctx.handwritten && this.x.proc.lookup(callee.name);
			return (
				(local ? null : this.ctx.functionType(callee.name)) ?? this.given(this.x.kindOf(callee))
			);
		}
		if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
			if (
				!callee.computed &&
				callee.object.type === 'Identifier' &&
				!this.x.proc.lookup(callee.object.name)
			) {
				const module = this.ctx.namespaces.get(callee.object.name);
				if (module)
					return (
						this.ctx.program.modules
							.get(lower(module))
							?.functions.get(lower(callee.property.name)) ?? null
					);
			}
			const owner =
				callee.object.type === 'ThisExpression' ? this.ctx.info.cls : this.x.classOf(callee.object);
			const prop = callee.property.name.replace(/^get_/, '');
			const member = owner?.members.get(lower(prop));
			// A call of a function that a field holds gives what that function gives, not a function.
			if (member?.kind === 'field' && member.type?.callable) return this.given(member.type);
			return member ? member.type : this.given(this.x.kindOf(callee));
		}
		return null;
	}

	/** The object that calling a function value gives; of a basic value nothing is said. */
	private given(t: VbaType | null): VbaType | null {
		const gives = t?.callable && this.ctx.handwritten ? t.returns?.() : null;
		return isStructured(gives) && !gives.promise ? gives : null;
	}
}
