// `console.log(a, b)`: `Debug.Print` of the values joined by spaces, as Node prints them. A text, a
// number and a boolean are themselves; an array and an object are laid out by `ShowText` of the
// support module, `[ 1, 'a' ]` and `{ a: 1 }`.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { keyOf } from '../shapes';
import { isPlainValue, type VbaType } from '../types';
import { atom, binaryOut, stringOut, type Out } from '../syntax';
import { bare } from './bare';
import { isNumber } from './numbers';
import { classFields } from './shown-fields';

const PRINTS = new Set(['log', 'info', 'warn', 'error', 'debug']);

export function consoleCall(
	x: ExpressionWriter,
	e: B.CallExpression,
	name: string,
	text: (e: B.Expression) => Out,
): string[] | null {
	if (name === 'table' && e.arguments.length) return table(x, e);
	if (!PRINTS.has(name))
		return x.ctx.handwritten
			? [x.unsupported(e, `console.${name} has no VBA form: Debug.Print only prints`).text]
			: null;
	x.ctx.substituteOnce(
		e,
		`console.${name} is Debug.Print (the Immediate window); numbers are written as VBA writes them (15 significant digits, the system's decimal separator)`,
	);
	const one = (a: B.Node): Out => {
		if (a.type === 'SpreadElement') return items(x, [a], true);
		const value = a as B.Expression;
		const t = x.kindOf(value);
		if (t?.big) return binaryOut('&', text(value), stringOut('n'));
		return isLaidOut(x, value, t) ? shown(x, value, t) : text(value);
	};
	const { head, rest } = formatted(x, e, one);
	// (With a list in front, which may be empty, they are one list.)
	if (!head.length && rest[0]?.type === 'SpreadElement')
		return [`Debug.Print ${items(x, rest, false).text}`];
	let joined = head[0] ?? null;
	for (const a of rest) {
		const spaced =
			joined && a.type !== 'SpreadElement' ? binaryOut('&', joined, stringOut(' ')) : joined;
		joined = spaced ? binaryOut('&', spaced, one(a)) : one(a);
	}
	return [joined ? `Debug.Print ${joined.text}` : 'Debug.Print'];
}

/** `...values`, and what may stand after them, as the text of one list. */
function items(x: ExpressionWriter, all: readonly B.Node[], isAfter: boolean): Out {
	const [first] = all as readonly B.SpreadElement[];
	const t = first && all.length === 1 ? x.kindOf(first.argument) : null;
	const text =
		first && t?.list
			? x.text(first.argument)
			: x.valueText({ type: 'ArrayExpression', elements: all } as B.ArrayExpression);
	if (
		!isAfter &&
		t?.list &&
		!t.list.missing &&
		/^(?:String|Double|Long|Integer)$/.test(t.list.name)
	)
		if (!t.list.list && !t.list.array && !t.list.big) return atom(`Join(${text}, " ")`);
	classFields(x.ctx);
	return atom(`${x.ctx.generated.support.call('ShowItems')}(${text}${isAfter ? ', " "' : ''})`);
}

/** `console.table(rows, names)`, in lines of + - and |. */
function table(x: ExpressionWriter, e: B.CallExpression): string[] {
	x.ctx.substituteOnce(
		e,
		'console.table prints its table with + - and |: the Immediate window has no characters for the lines that Node draws',
	);
	classFields(x.ctx);
	const args = e.arguments.map((a) => x.valueText(a as B.Expression));
	return [`Debug.Print ${x.ctx.generated.support.call('TableText')}(${args.join(', ')})`];
}

/** `console.log('%s is %d', name, n)`: the first text with the values in it, and what is left. */
function formatted(
	x: ExpressionWriter,
	e: B.CallExpression,
	one: (a: B.Node) => Out,
): { head: Out[]; rest: B.Node[] } {
	const [first, ...values] = e.arguments as B.Node[];
	const whole = { head: [], rest: e.arguments as B.Node[] };
	if (!x.ctx.handwritten || first?.type !== 'StringLiteral' || !values.length) return whole;
	const pieces = first.value.split(/(%[sdifjoOc%])/);
	if (pieces.length === 1) return whole;
	const out: Out[] = [];
	let words = '';
	for (const piece of pieces) {
		const kind = /^%[sdifjoOc%]$/.test(piece) ? piece.charAt(1) : '';
		const value = kind && kind !== '%' ? values[0] : undefined;
		if (kind === '%') words += '%';
		else if (!value) words += piece;
		else {
			values.shift();
			if (kind === 'c') continue;
			const isNumeric = isNumber(x.kindOf(value)?.name ?? '');
			if (value.type === 'SpreadElement' || !(kind === 's' || (/[dif]/.test(kind) && isNumeric)))
				return {
					head: [
						x.unsupported(
							e,
							`${piece} in the text of console.log has no VBA form for this value: %s takes any value, %d, %i and %f a number`,
						),
					],
					rest: [],
				};
			if (words) out.push(x.literal(words));
			words = '';
			out.push(kind === 'i' ? atom(`CStr(Fix(${x.text(value as B.Expression)}))`) : one(value));
		}
	}
	if (words || !out.length) out.push(x.literal(words));
	return { head: [out.reduce((acc, p) => binaryOut('&', acc, p))], rest: values };
}

/** Whether a value is, or may be, one that Node prints with its parts. */
function isLaidOut(x: ExpressionWriter, e: B.Expression, t: VbaType | null): boolean {
	if (!x.ctx.handwritten || t?.symbol || t?.regex || t?.error || t?.response || t?.promise)
		return false;
	return e.type !== 'NullLiteral' && !isPlain(x, e);
}

/** Methods of a list that give one of its items. */
const ITEM = /^(?:at|find|findLast|pop|shift)$/;

/** Methods that give a text or a number, whatever they are called on. */
const TEXT = /^(?:join|toString|toFixed|toISOString|indexOf|charAt|charCodeAt|codePointAt)$/;
/** Members that hold a text or a number. (What an error says, though any value can be thrown.) */
const PLAIN_MEMBER = /^(?:length|size|message|description)$/;

/** Whether a value is a text, a number, a boolean or missing. */
function isPlain(x: ExpressionWriter, at: B.Node, depth = 0): boolean {
	const e = bare(at);
	const t = x.kindOf(e);
	if (isPlainValue(t) || t?.nan) return true;
	if ((t && t.name !== 'Variant') || depth > 8) return false;
	const { statics } = x.ctx.program;
	if (isPlainValue(statics.of(e))) return true;
	switch (e.type) {
		case 'BinaryExpression':
		case 'UnaryExpression':
			return true;
		case 'Identifier': {
			if (e.name === 'undefined') return true;
			const value = statics.constantValue(e);
			return !!value && isPlain(x, value, depth + 1);
		}
		case 'ConditionalExpression':
			return [e.consequent, e.alternate].every((v) => isPlain(x, v, depth + 1));
		case 'LogicalExpression':
			return [e.left, e.right].every((v) => isPlain(x, v, depth + 1));
		case 'CallExpression':
		case 'OptionalCallExpression':
			return isPlainCall(x, e);
		case 'MemberExpression':
		case 'OptionalMemberExpression':
			return isPlainMember(x, e);
		default:
			return false;
	}
}

function isPlainCall(
	x: ExpressionWriter,
	{ callee }: B.CallExpression | B.OptionalCallExpression,
): boolean {
	if (isPlainValue(x.kindOf(callee)?.returns?.() ?? null)) return true;
	if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
		return false;
	const { object, property } = callee;
	if (callee.computed || property.type !== 'Identifier') return false;
	if (object.type === 'Identifier' && (object.name === 'Math' || object.name === 'Number'))
		return true;
	const t = x.kindOf(object);
	if (t?.dict === 'map') return property.name === 'get' && !!t.shape?.isPlain?.();
	if (TEXT.test(property.name)) return true;
	return ITEM.test(property.name) && isPlainValue(t?.list ?? null);
}

function isPlainMember(
	x: ExpressionWriter,
	e: B.MemberExpression | B.OptionalMemberExpression,
): boolean {
	const t = x.kindOf(e.object);
	const name = keyOf(e.property, e.computed);
	if (t?.dict === 'record') {
		const field = name === null ? undefined : t.shape?.field(name);
		return field ? !!field.plain : !!t.shape?.isPlain?.();
	}
	if (t?.match) return true;
	if (t?.list && e.computed) return isPlainValue(t.list);
	return !e.computed && PLAIN_MEMBER.test(name ?? '') && !x.classOf(e.object);
}

function shown(x: ExpressionWriter, e: B.Expression, t: VbaType | null): Out {
	const { support } = x.ctx.generated;
	classFields(x.ctx);
	const kind = t?.dict === 'map' ? ', "Map"' : t?.dict === 'set' ? ', "Set"' : '';
	return atom(`${support.call('ShowText')}(${x.valueText(e)}${kind})`);
}
