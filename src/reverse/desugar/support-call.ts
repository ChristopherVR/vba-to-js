// A call of a procedure of the support module, as a pass writes it in the syntax tree. The callee
// is a name no TypeScript can hold, so `substitutes/support-calls.ts` knows it from the program's.
import type * as B from '@babel/types';
import { id } from './rewrite';

/** What marks the callee; the procedure's name follows. */
export const SUPPORT = ' support ';

/** A call node with the type of its value, when the pass knows it. */
export type SupportCall = B.CallExpression & { gives?: B.TSType | null };

export const support = (
	procedure: string,
	args: readonly B.Node[] = [],
	gives?: B.TSType | null,
): SupportCall =>
	({
		type: 'CallExpression',
		callee: id(SUPPORT + procedure),
		arguments: args,
		...(gives && { gives }),
	}) as unknown as SupportCall;

/** The procedure a call names, or null for any other node. */
export function supportName(e: B.Node | null | undefined): string | null {
	if (e?.type !== 'CallExpression' || e.callee.type !== 'Identifier') return null;
	const { name } = e.callee;
	return name.startsWith(SUPPORT) ? name.slice(SUPPORT.length) : null;
}

export const typeRef = (name: string): B.TSTypeReference =>
	({ type: 'TSTypeReference', typeName: id(name) }) as B.TSTypeReference;

export const listOf = (elementType: B.TSType): B.TSArrayType =>
	({ type: 'TSArrayType', elementType }) as B.TSArrayType;

export const keyword = (name: 'Any' | 'String' | 'Number' | 'Boolean'): B.TSType =>
	({ type: `TS${name}Keyword` }) as B.TSType;

export const arrow = (params: readonly B.Node[], body: B.Node): B.ArrowFunctionExpression =>
	({
		type: 'ArrowFunctionExpression',
		params,
		body,
		async: false,
		expression: body.type !== 'BlockStatement',
	}) as unknown as B.ArrowFunctionExpression;
