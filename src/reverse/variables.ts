// Declarations on the way back: `let x: Long = 0` is `Dim x As Long`, `const x = 5` with a
// constant value is `Const x = 5`, `newArray('Long', [1, 3])` gives the bounds of `Dim a(1 To 3)`,
// a `ref<T>()` cell is a plain variable, and an initial value other than the type's default is
// an assignment after the `Dim`. Module-level declarations are `Private`/`Public` (a class's
// fields likewise).
import type * as B from '@babel/types';
import { OPERATOR_OF_HELPER, isImplicitConversion } from '../bridge/names';
import type { ProcedureContext } from './context';
import { shortType } from './declaration-style';
import type { ExpressionWriter } from './expressions';
import { isPlain } from './shapes';
import { isConstantText } from './syntax';
import { VARIANT, asClause, heldArray, type VbaType } from './types';

/** A statement that gives a variable the value a new one of its type has (in a loop). */
export function defaultStore(name: string, t: VbaType | null): string {
	if (t?.array) return `Erase ${name}`;
	if (t?.object && !t.list) return `Set ${name} = Nothing`;
	switch (t?.name) {
		case 'String':
			return `${name} = ""`;
		case 'Boolean':
			return `${name} = False`;
		case 'Byte':
		case 'Integer':
		case 'Long':
		case 'LongLong':
		case 'Single':
		case 'Double':
		case 'Currency':
		case 'Decimal':
		case 'Date':
			return `${name} = 0`;
		default:
			return `${name} = Empty`;
	}
}

/** One declared variable or constant, ready to write. */
export interface Declared {
	/** `Dim x As Long`, `Const x As Long = 5`, `Dim a(1 To 3) As String`. */
	readonly text: string;
	/** An assignment the declaration's initial value needs, if any (`x = 5`). */
	readonly assign: string | null;
	/** `ReDim a(n)` when the bounds are not constant. */
	readonly redim: string | null;
}

const lower = (s: string): string => s.toLowerCase();

/** The bounds of `newArray`/`ReDim` arguments: `5`, `[1, 3]` as `1 To 3`. */
export function boundsText(x: ExpressionWriter, bounds: readonly B.Node[]): string {
	return bounds
		.map((b) =>
			b.type === 'ArrayExpression' && b.elements.length === 2
				? `${x.text(b.elements[0] as B.Expression)} To ${x.text(b.elements[1] as B.Expression)}`
				: x.text(b as B.Expression),
		)
		.join(', ');
}

/** Whether an expression is a compile-time constant (literals, operators on them, enum members). */
export function isConstant(e: B.Node, x: ExpressionWriter): boolean {
	switch (e.type) {
		case 'NumericLiteral':
		case 'BooleanLiteral':
			return true;
		case 'StringLiteral':
			return isConstantText(e.value, !x.ctx.handwritten);
		case 'TemplateLiteral':
			return (
				e.quasis.every((q) => isConstantText(q.value.cooked ?? '', !x.ctx.handwritten)) &&
				e.expressions.every((p) => isConstant(p, x))
			);
		case 'UnaryExpression':
			return isConstant(e.argument, x) && x.sub.bits.isConstant(e);
		case 'BinaryExpression':
			return isConstant(e.left, x) && isConstant(e.right, x) && x.sub.bits.isConstant(e);
		case 'Identifier':
		// Another constant, or a library constant such as vbCrLf.
		{
			const helper = x.ctx.helpers.get(e.name);
			if (helper) return /^vb[A-Z]/.test(helper);
			const variable = x.proc.lookup(e.name);
			if (variable) return variable.constant === true;
			const from = x.ctx.imported.get(e.name);
			return (
				!!from &&
				!x.ctx.handwritten &&
				x.ctx.program.modules.get(lower(from.module))?.publicConstants.has(from.name) === true
			);
		}
		case 'MemberExpression': {
			if (e.object.type !== 'Identifier') return false;
			if (x.ctx.program.enums.has(lower(e.object.name))) return true;
			if (x.ctx.handwritten || e.computed || e.property.type !== 'Identifier') return false;
			const from = x.ctx.namespaces.get(e.object.name);
			return (
				!!from &&
				x.ctx.program.modules.get(lower(from))?.publicConstants.has(e.property.name) === true
			);
		}
		case 'CallExpression': {
			// `vbMul(A, 4)`, `asLong(...)`, `dateLit(...)` of constants are constant expressions.
			const helper = x.calls.helperName(e.callee);
			if (helper === 'foldedDouble')
				return e.arguments.every(
					(arg, i) => (i === 1 && arg.type === 'NullLiteral') || isConstant(arg, x),
				);
			const pure =
				helper &&
				(helper in OPERATOR_OF_HELPER ||
					isImplicitConversion(helper) ||
					[
						'dateLit',
						'numericLiteral',
						'asNumericVariant',
						'nativeVariant',
						'hostNumber',
						'vbNeg',
						'vbNot',
						'finishDouble',
						'finishCurrency',
						'doubleOperand',
						'extendedDouble',
						'negateDouble',
					].includes(helper));
			return !!pure && e.arguments.every((a) => isConstant(a, x));
		}
		default:
			return false;
	}
}

/** Whether `init` is the value a new variable of type `t` already has (so no assignment). */
export function isDefault(
	init: B.Node | null | undefined,
	t: VbaType,
	x: ExpressionWriter,
): boolean {
	if (!init) return true;
	// (A Variant starts as Empty: one that is Nothing was given it.)
	if (init.type === 'Identifier' && init.name === 'Nothing' && t.name === 'Variant') return false;
	if (init.type === 'Identifier')
		return ['Nothing', 'ZeroDate', 'undefined', 'Empty'].includes(init.name);
	if (init.type === 'NullLiteral') return t.name === 'String';
	// `0 as Color`, for an Enum that has no such member.
	if (init.type === 'TSAsExpression') return isDefault(init.expression, t, x);
	if (init.type === 'NumericLiteral') return init.value === 0 && t.name !== 'Variant';
	if (init.type === 'StringLiteral') return init.value === '' && t.name === 'String' && !t.nullText;
	if (init.type === 'BooleanLiteral') return !init.value && t.name === 'Boolean';
	if (init.type === 'CallExpression' && init.callee.type === 'Identifier') {
		const name = init.callee.name;
		if (x.calls.helperName(init.callee) === 'fixedString')
			return (
				init.arguments.length === 1 &&
				!!init.arguments[0] &&
				(typeof t.fixedStringWidth === 'string'
					? isConstant(init.arguments[0], x)
					: init.arguments[0].type === 'NumericLiteral' &&
						init.arguments[0].value === t.fixedStringWidth)
			);
		// A record's factory (`newPoint()`) and an array without bounds are the default.
		const home = x.ctx.imported.get(name) ?? { module: x.ctx.info.name, name };
		if (x.ctx.program.factories.has(`${lower(home.module)}.${home.name}`)) return true;
		if (name === 'newArray') return init.arguments.length <= 1;
		if (['ref', 'heldObject'].includes(x.calls.helperName(init.callee) ?? ''))
			return isDefault(init.arguments[0], t, x);
	}
	return false;
}

/** The type a declarator declares: its annotation, else what its initial value is. */
export function declaredType(
	d: B.VariableDeclarator,
	x: ExpressionWriter,
	/** A `const`, whose value stays the whole number it is. */
	isConst = false,
): VbaType {
	const id = d.id as B.Identifier;
	const annotation =
		id.typeAnnotation?.type === 'TSTypeAnnotation' ? id.typeAnnotation.typeAnnotation : null;
	const init = d.init;
	const typed = (t: VbaType): VbaType => {
		const helper = init?.type === 'CallExpression' ? x.calls.helperName(init.callee) : null;
		return x.ctx.handwritten &&
			helper !== 'newArray' &&
			helper !== 'newObjectArray' &&
			helper !== 'newFixedStringArray' &&
			helper !== 'redimmed'
			? heldArray(t)
			: t;
	};
	if (annotation) {
		const t = x.ctx.program.typeOf(annotation) ?? VARIANT;
		if (
			t.name === 'Variant' &&
			!t.list &&
			!t.array &&
			annotation.type !== 'TSTypeReference' &&
			annotation.type !== 'TSAnyKeyword' &&
			annotation.type !== 'TSUnknownKeyword'
		)
			x.ctx.substitute(
				annotation,
				'This type has no single VBA type; the variable is a Variant, which holds any of its values',
			);
		// `const p: any = JSON.parse(s)`: the parts of the value are still a Dictionary's.
		if (annotation.type === 'TSAnyKeyword' && init) {
			const given = x.kindOf(init);
			if (given?.json || given?.match) return given;
			if (x.types.isForeign(init)) return FOREIGN;
		}
		return typed(t);
	}
	if (init?.type === 'CallExpression' && init.callee.type === 'Identifier') {
		const name = init.callee.name;
		if (x.calls.helperName(init.callee) === 'ref' && init.typeParameters?.params[0])
			return x.ctx.program.typeOf(init.typeParameters.params[0]) ?? VARIANT;
		if (
			(name === 'newArray' || name === 'redimmed') &&
			init.arguments[0]?.type === 'StringLiteral'
		) {
			const element = init.arguments[0].value;
			const rank = Math.max(init.arguments.length - 1, 1);
			return { ...VARIANT, name: element, array: true, rank };
		}
	}
	if (x.ctx.handwritten && !isConst && init?.type === 'NullLiteral')
		return x.ctx.program.statics.stored(id);
	const t = (init ? x.kindOf(init) : null) ?? VARIANT;
	// A TypeScript number is a Double: `let total = 0` may hold 2.5 later.
	const isWhole = t.name === 'Long' && !t.array && !t.list;
	if (x.ctx.handwritten && isWhole && (!isConst || init?.type === 'NumericLiteral'))
		return { ...t, name: 'Double' };
	return isPlain(t) && x.ctx.handwritten && init && x.types.isForeign(init) ? FOREIGN : t;
}

/** The parameter `refTo(() => x, ...)` stands for as the value of a local. */
function ownPlace(init: B.CallExpression, x: ExpressionWriter): string | null {
	const get = init.arguments[0];
	return x.calls.helperName(init.callee) === 'refTo' &&
		get?.type === 'ArrowFunctionExpression' &&
		get.body.type === 'Identifier'
		? get.body.name
		: null;
}

/** A value of the host, of which only its own documentation tells what it is. */
const FOREIGN: VbaType = { ...VARIANT, foreign: true };

/** A declarator as VBA: the declaration and what its initial value needs. */
export function declare(
	keyword: string,
	d: B.VariableDeclarator,
	isConst: boolean,
	x: ExpressionWriter,
	proc: ProcedureContext,
	vbaName?: string,
	/** The initialiser of the module sets the value: `assign` is not written here. */
	later = false,
): Declared {
	const id = d.id as B.Identifier;
	const type = declaredType(d, x, isConst);
	// A local takes a name of its own: VBA declares a name once per procedure.
	const held = type.missing && type.object ? 'Variant' : type.name;
	const key = `${held}${type.array ? '()' : ''}${type.list ? '[]' : ''}`;
	const local = vbaName === undefined && keyword === 'Dim' ? proc.localName(id.name, key) : null;
	const name = vbaName ?? local?.name ?? x.name(id.name);
	const dimmed = (text: string): string => (local && !local.dim ? '' : text);
	const init = d.init ?? null;
	if (init?.type === 'CallExpression' && x.calls.helperName(init.callee) === 'basicLocal') {
		proc.declare(id.name, { vbaName: name, type: VARIANT, ref: true }, id);
		return { text: '', assign: null, redim: null };
	}
	// The cell of a ByVal parameter whose address is taken: the parameter itself.
	const place = init?.type === 'CallExpression' && !x.ctx.handwritten ? ownPlace(init, x) : null;
	if (place) {
		proc.bind(id.name, { vbaName: x.name(place), type: VARIANT, ref: true });
		return { text: '', assign: null, redim: null };
	}
	const isRef = init?.type === 'CallExpression' && x.calls.helperName(init.callee) === 'ref';
	const auto =
		init?.type === 'CallExpression' &&
		x.calls.helperName(init.callee) === 'autoNew' &&
		type.object &&
		type.ref;
	const asType =
		type.name === 'Variant' && !type.array && !id.typeAnnotation
			? ''
			: (shortType(x.ctx, name, type) ?? asClause(type));
	if (isConst && init) {
		// VBA has no constant of an enum's type (a syntax error): its members are Longs.
		const isEnum = x.ctx.program.enums.has(type.name.toLowerCase());
		const as = !id.typeAnnotation ? '' : isEnum ? ' As Long' : asType;
		const text = `${keyword === 'Dim' ? '' : `${keyword} `}Const ${name}${as} = ${x.text(init)}`;
		proc.declare(id.name, { vbaName: name, type, ref: false, constant: true }, id);
		return { text, assign: null, redim: null };
	}
	proc.declare(id.name, { vbaName: name, type, ref: isRef || auto }, id);
	if (auto)
		return { text: dimmed(`${keyword} ${name} As New ${type.name}`), assign: null, redim: null };
	const valueNode = isRef ? init.arguments[0] : init;
	const helper = valueNode?.type === 'CallExpression' ? x.calls.helperName(valueNode.callee) : null;
	let dims = '';
	let redim: string | null = null;
	if (
		valueNode?.type === 'CallExpression' &&
		(helper === 'newArray' || helper === 'newObjectArray' || helper === 'newFixedStringArray')
	) {
		const bounds = valueNode.arguments.slice(1);
		const constant = bounds.every((b) =>
			b.type === 'ArrayExpression'
				? b.elements.every((e) => !!e && isConstant(e, x))
				: isConstant(b, x),
		);
		const text = boundsText(x, bounds);
		if (constant) dims = `(${text})`;
		else {
			dims = '()';
			redim = `ReDim ${name}(${text})`;
		}
	} else if (type.array) dims = '()';
	// `let x: C = new C()` is `Dim x As New C` (VBA creates it on first use instead).
	if (
		valueNode?.type === 'NewExpression' &&
		valueNode.arguments.length === 0 &&
		valueNode.callee.type === 'Identifier' &&
		valueNode.callee.name === type.name &&
		!type.array &&
		!x.ctx.handwritten
	) {
		return { text: dimmed(`${keyword} ${name} As New ${type.name}`), assign: null, redim: null };
	}
	const clause = helper === 'newObjectArray' && type.object ? ` As New ${type.name}` : asType;
	const events = type.withEvents ? 'WithEvents ' : '';
	// `Private property As Long` starts a property procedure for VBA; `Dim` declares the same variable.
	const how = keyword === 'Private' && name.toLowerCase() === 'property' ? 'Dim' : keyword;
	const text = dimmed(`${how} ${events}${name}${dims}${clause}`);
	if (
		isDefault(init, type, x) ||
		dims !== '' ||
		(init?.type === 'CallExpression' &&
			init.callee.type === 'Identifier' &&
			init.callee.name === 'redimmed')
	) {
		const r =
			init?.type === 'CallExpression' &&
			init.callee.type === 'Identifier' &&
			init.callee.name === 'redimmed'
				? `ReDim ${name}(${boundsText(x, init.arguments.slice(1))})`
				: redim;
		return { text, assign: null, redim: r };
	}
	if (later) return { text, assign: name, redim: null };
	const value = valueNode ? x.text(valueNode as B.Expression) : 'Empty';
	if (x.ctx.handwritten && valueNode) {
		const known = type.name === 'Variant' && !type.list ? null : type;
		return { text, assign: x.store(name, valueNode, value, known), redim: null };
	}
	const set = (type.object && !type.array) || (valueNode ? x.isObject(valueNode) : false);
	return { text, assign: `${set ? 'Set ' : ''}${name} = ${value}`, redim: null };
}
