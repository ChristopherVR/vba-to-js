// The uncalled arrow in the declared-length helper describes the source variable. It is not a
// VBA closure, so expression reversal and capture analysis use the same validated shape.
import type * as B from '@babel/types';

export function declaredLengthCall(
	call: B.CallExpression,
): { readonly form: string; readonly operand: B.Expression } | null {
	const [form, type, operand, bytes] = call.arguments;
	if (
		call.arguments.length > 4 ||
		(bytes && bytes.type !== 'NumericLiteral') ||
		form?.type !== 'StringLiteral' ||
		!/^(?:VBA\.)?(?:Strings\.)?LenB?$/.test(form.value) ||
		type?.type !== 'NumericLiteral' ||
		operand?.type !== 'ArrowFunctionExpression' ||
		operand.async ||
		operand.params.length !== 0 ||
		operand.body.type === 'BlockStatement'
	)
		return null;
	return { form: form.value, operand: operand.body };
}
