import type * as B from '@babel/types';

/** An expression without the casts and parentheses around it. */
export const bare = (e: B.Node): B.Node =>
	e.type === 'TSAsExpression' ||
	e.type === 'TSNonNullExpression' ||
	e.type === 'TSSatisfiesExpression' ||
	e.type === 'TSTypeAssertion' ||
	e.type === 'ParenthesizedExpression'
		? bare(e.expression)
		: e;
