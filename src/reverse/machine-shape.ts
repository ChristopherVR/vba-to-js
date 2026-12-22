// How the translator's state machine looks: the labelled loop around a switch on the state, the
// statements that change the state and the cleanup of its For Each cursors.
import type * as B from '@babel/types';
import type { ModuleContext } from './context';

export const MACHINE = 'machine';

/** Whether a statement list holds the translator's state machine. */
export function hasMachine(body: readonly B.Statement[]): boolean {
	return body.some((s) => isMachine(s));
}

/** A For Each cursor lives across handler jumps and is closed on every exit.
 * Only unwrap this exact cleanup around the generated machine. */
export function unwrapMachineCleanup(body: B.Statement[], ctx: ModuleContext): B.Statement[] {
	const flow = new Set<string>();
	return body.map((s) => {
		if (s.type === 'VariableDeclaration') {
			for (const d of s.declarations) {
				if (
					d.id.type === 'Identifier' &&
					d.init?.type === 'CallExpression' &&
					d.init.callee.type === 'Identifier' &&
					ctx.helpers.get(d.init.callee.name) === 'machineState'
				)
					flow.add(d.id.name);
			}
		}
		if (
			s.type !== 'TryStatement' ||
			s.handler ||
			s.finalizer?.body.length !== 1 ||
			s.block.body.length !== 1
		)
			return s;
		const loop = s.block.body[0];
		const end = s.finalizer.body[0];
		if (
			!loop ||
			!isMachine(loop) ||
			end?.type !== 'ExpressionStatement' ||
			end.expression.type !== 'CallExpression' ||
			end.expression.arguments.length
		)
			return s;
		const method = end.expression.callee;
		return method.type === 'MemberExpression' &&
			!method.computed &&
			method.object.type === 'Identifier' &&
			flow.has(method.object.name) &&
			method.property.type === 'Identifier' &&
			method.property.name === 'closeAll'
			? loop
			: s;
	});
}

export function isMachine(s: B.Statement): s is B.LabeledStatement & { body: B.ForStatement } {
	return (
		s.type === 'LabeledStatement' &&
		s.label.name === MACHINE &&
		s.body.type === 'ForStatement' &&
		!s.body.init &&
		!s.body.test &&
		!s.body.update
	);
}

export function machineSwitch(s: B.LabeledStatement) {
	const loop = s.body as B.ForStatement;
	const inner = loop.body.type === 'BlockStatement' ? loop.body.body : [loop.body];
	const tryBlock = inner[0]?.type === 'TryStatement' ? inner[0].block.body : inner;
	return tryBlock.find((x): x is B.SwitchStatement => x.type === 'SwitchStatement');
}

export const assigns = (s: B.Statement | undefined, name: string): B.Expression | null =>
	s?.type === 'ExpressionStatement' &&
	s.expression.type === 'AssignmentExpression' &&
	s.expression.left.type === 'Identifier' &&
	s.expression.left.name === name
		? s.expression.right
		: null;

export const isContinue = (s: B.Statement | undefined): boolean =>
	s?.type === 'ContinueStatement' && s.label?.name === MACHINE;
