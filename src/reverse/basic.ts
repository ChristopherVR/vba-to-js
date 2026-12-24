import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';

/** Restore plain Basic assignments, or spell out the access for a VBA-only export. */
export function basicStore(
	x: ExpressionWriter,
	target: string,
	value: B.Expression,
): string | undefined {
	if (value.type !== 'CallExpression') return;
	const [arg, mode] = value.arguments as B.Expression[];
	if (!arg) return;
	const helper = x.calls.helperName(value.callee);
	if (helper === 'escapeReference' || helper === 'variantResult') return basicStore(x, target, arg);
	if (helper !== 'basicValue' || mode?.type !== 'StringLiteral') return;
	if (mode.value === 'let') return `Let ${target} = ${x.text(arg)}`;
	if (x.ctx.basic) return `${target} = ${x.text(arg)}`;
	if (mode.value === 'object') return `Set ${target} = ${x.text(arg)}`;
	return variantStore(x, target, arg);
}

/** A Variant can hold either an array or an object with a default Let property.
 * Only an array can store the reference through a bare indexed assignment. */
export function variantStore(
	x: ExpressionWriter,
	target: string,
	arg: B.Expression,
	indexedBase?: string,
): string {
	const type = x.kindOf(arg);
	const text = x.text(arg);
	if (type && type.name !== 'Variant') {
		if (!x.isObject(arg)) return `${target} = ${text}`;
		if (!indexedBase) return `Set ${target} = ${text}`;
		return `If IsArray(${indexedBase}) Then Set ${target} = ${text} Else ${target} = ${text}`;
	}
	return unknownStore(x, target, arg, text, indexedBase);
}

/** Evaluate an unknown result once before choosing Set or Let. */
export function unknownStore(
	x: ExpressionWriter,
	target: string,
	arg: B.Expression,
	text: string,
	indexedBase?: string,
): string {
	let v = text;
	const plainVariable = x.ctx.options.vbaOnly
		? arg.type === 'Identifier' && /^[A-Za-z_]\w*$/.test(text)
		: /^[A-Za-z_][\w.]*$/.test(text) &&
			// `x.take` is a call without arguments, which must run once.
			!(x.ctx.handwritten && /Call|Await|New/.test(arg.type));
	if (!plainVariable) {
		v = x.temp('value', null);
		x.before(() => x.st.emit(x.store(v, arg, text)));
	}
	const array = indexedBase ? `IsArray(${indexedBase}) And ` : '';
	return `If ${array}IsObject(${v}) Then Set ${target} = ${v} Else ${target} = ${v}`;
}
