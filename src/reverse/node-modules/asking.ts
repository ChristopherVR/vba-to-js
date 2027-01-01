// How a program asks for a module of Node: `require('path')`, `import path from 'node:path'`.
import type * as B from '@babel/types';

/** Whether a path names a module of Node. */
export const namesNode =
	(name: string) =>
	(source: string): boolean =>
		source.replace(/^node:/, '') === name;

/** Whether a node is `require(path)` of a path that passes a test. */
export const asked = (
	n: B.Node | null | undefined,
	path: (source: string) => boolean,
): n is B.CallExpression =>
	n?.type === 'CallExpression' &&
	n.callee.type === 'Identifier' &&
	n.callee.name === 'require' &&
	n.arguments[0]?.type === 'StringLiteral' &&
	path(n.arguments[0].value);

export const asText = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;
