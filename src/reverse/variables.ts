// Declarations on the way back: `let x: Long = 0` is `Dim x As Long`, `const x = 5` with a
// constant value is `Const x = 5`, `newArray('Long', [1, 3])` gives the bounds of `Dim a(1 To 3)`,
// a `ref<T>()` cell is a plain variable, and an initial value other than the type's default is
// an assignment after the `Dim`. Module-level declarations are `Private`/`Public` (a class's
// fields likewise).
import type * as B from '@babel/types';
import { OPERATOR_OF_HELPER, isImplicitConversion } from '../bridge/names';
import type { ProcedureContext } from './context';
import type { ExpressionWriter } from './expressions';
import { VARIANT, type VbaType } from './types';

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
		case 'StringLiteral':
		case 'BooleanLiteral':
			return true;
		case 'TemplateLiteral':
			return e.expressions.every((p) => isConstant(p, x));
		case 'UnaryExpression':
			return isConstant(e.argument, x);
		case 'BinaryExpression':
			return isConstant(e.left, x) && isConstant(e.right, x);
		case 'Identifier':
		// Another constant, or a library constant such as vbCrLf.
		{
			const helper = x.ctx.helpers.get(e.name);
			return helper ? /^vb[A-Z]/.test(helper) : x.proc.lookup(e.name)?.constant === true;
		}
		case 'MemberExpression':
			return e.object.type === 'Identifier' && x.ctx.program.enums.has(lower(e.object.name));
		case 'CallExpression': {
			// `vbMul(A, 4)`, `asLong(...)`, `dateLit(...)` of constants are constant expressions.
			const helper = x.calls.helperName(e.callee);
			const pure =
				helper &&
				(helper in OPERATOR_OF_HELPER ||
					isImplicitConversion(helper) ||
					['dateLit', 'vbNeg', 'vbNot'].includes(helper));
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
	if (init.type === 'Identifier')
		return ['Nothing', 'ZeroDate', 'undefined', 'Empty'].includes(init.name);
	if (init.type === 'NumericLiteral') return init.value === 0 && t.name !== 'Variant';
	if (init.type === 'StringLiteral') return init.value === '' && t.name === 'String';
	if (init.type === 'BooleanLiteral') return !init.value && t.name === 'Boolean';
	if (init.type === 'CallExpression' && init.callee.type === 'Identifier') {
		const name = init.callee.name;
		// A record's factory (`newPoint()`) and an array without bounds are the default.
		if (/^new[A-Z]/.test(name) && x.ctx.program.records.has(lower(name.slice(3))))
			return init.arguments.length === 0;
		if (name === 'newArray') return init.arguments.length <= 1;
		if (name === 'ref') return isDefault(init.arguments[0], t, x);
	}
	return false;
}

/** The type a declarator declares: its annotation, else what its initial value is. */
export function declaredType(d: B.VariableDeclarator, x: ExpressionWriter): VbaType {
	const id = d.id as B.Identifier;
	const annotation =
		id.typeAnnotation?.type === 'TSTypeAnnotation' ? id.typeAnnotation.typeAnnotation : null;
	if (annotation) {
		const t = x.ctx.program.typeOf(annotation) ?? VARIANT;
		if (
			t.name === 'Variant' &&
			annotation.type !== 'TSTypeReference' &&
			annotation.type !== 'TSAnyKeyword'
		)
			x.ctx.unsupported(annotation, 'This type has no VBA spelling; the variable is a Variant');
		return t;
	}
	const init = d.init;
	if (init?.type === 'CallExpression' && init.callee.type === 'Identifier') {
		const name = init.callee.name;
		if (name === 'ref' && init.typeParameters?.params[0])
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
	return (init ? x.kindOf(init) : null) ?? VARIANT;
}

/** A declarator as VBA: the declaration and what its initial value needs. */
export function declare(
	keyword: string,
	d: B.VariableDeclarator,
	isConst: boolean,
	x: ExpressionWriter,
	proc: ProcedureContext,
	vbaName?: string,
): Declared {
	const id = d.id as B.Identifier;
	const name = vbaName ?? x.name(id.name);
	const type = declaredType(d, x);
	const init = d.init ?? null;
	const isRef =
		init?.type === 'CallExpression' &&
		init.callee.type === 'Identifier' &&
		init.callee.name === 'ref';
	const asType =
		type.name === 'Variant' && !type.array && !id.typeAnnotation ? '' : ` As ${type.name}`;
	if (isConst && init) {
		const text = `${keyword === 'Dim' ? '' : `${keyword} `}Const ${name}${id.typeAnnotation ? asType : ''} = ${x.text(init)}`;
		proc.declare(id.name, { vbaName: name, type, ref: false, constant: true }, id);
		return { text, assign: null, redim: null };
	}
	proc.declare(id.name, { vbaName: name, type, ref: isRef }, id);
	let dims = '';
	let redim: string | null = null;
	if (
		init?.type === 'CallExpression' &&
		init.callee.type === 'Identifier' &&
		init.callee.name === 'newArray'
	) {
		const bounds = init.arguments.slice(1);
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
		init?.type === 'NewExpression' &&
		init.arguments.length === 0 &&
		init.callee.type === 'Identifier' &&
		init.callee.name === type.name &&
		!type.array
	) {
		return { text: `${keyword} ${name} As New ${type.name}`, assign: null, redim: null };
	}
	const text = `${keyword} ${name}${dims}${asType}`;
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
	const valueNode = isRef ? (init as B.CallExpression).arguments[0] : init;
	const value = valueNode ? x.text(valueNode as B.Expression) : 'Empty';
	const set = (type.object && !type.array) || (valueNode ? x.isObject(valueNode) : false);
	return { text, assign: `${set ? 'Set ' : ''}${name} = ${value}`, redim: null };
}
