// Nodes that the pass over shared arrays writes, besides those of `desugar/rewrite`.
import type * as B from '@babel/types';

const make = <T extends B.Node>(n: Record<string, unknown>): T => n as unknown as T;

export const numericLiteral = (value: number): B.NumericLiteral =>
	make({ type: 'NumericLiteral', value });

export const stringLiteral = (value: string): B.StringLiteral =>
	make({ type: 'StringLiteral', value });

export const booleanLiteral = (value: boolean): B.BooleanLiteral =>
	make({ type: 'BooleanLiteral', value });

export const thisExpression = (): B.ThisExpression => make({ type: 'ThisExpression' });

export const binaryExpression = (
	operator: B.BinaryExpression['operator'],
	left: B.Expression,
	right: B.Expression,
): B.BinaryExpression => make({ type: 'BinaryExpression', operator, left, right });

export const not = (argument: B.Expression): B.UnaryExpression =>
	make({ type: 'UnaryExpression', operator: '!', prefix: true, argument });

export const increment = (argument: B.Expression): B.UpdateExpression =>
	make({ type: 'UpdateExpression', operator: '++', prefix: false, argument });

export const callExpression = (callee: B.Expression, args: B.Expression[]): B.CallExpression =>
	make({ type: 'CallExpression', callee, arguments: args });

export const ifStatement = (test: B.Expression, consequent: B.Statement): B.IfStatement =>
	make({ type: 'IfStatement', test, consequent, alternate: null });

export const breakStatement = (): B.BreakStatement => make({ type: 'BreakStatement', label: null });

export const forStatement = (
	init: B.VariableDeclaration,
	test: B.Expression,
	update: B.Expression,
	body: B.Statement,
): B.ForStatement => make({ type: 'ForStatement', init, test, update, body });

export const variableDeclarator = (
	id: B.Node,
	init: B.Expression | null = null,
): B.VariableDeclarator => make({ type: 'VariableDeclarator', id, init });

export const variableDeclaration = (d: B.VariableDeclarator): B.VariableDeclaration =>
	make({ type: 'VariableDeclaration', kind: 'let', declarations: [d] });

export const arrayPattern = (elements: B.Node[]): B.ArrayPattern =>
	make({ type: 'ArrayPattern', elements });
