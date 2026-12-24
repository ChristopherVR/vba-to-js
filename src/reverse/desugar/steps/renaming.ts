// The body of a generator in the terms of its class: a local is a field, and the error of a `catch`
// is its message.
import type * as B from '@babel/types';
import type { Project } from '../files';
import { id, isFunction, member, rewrite, self } from '../rewrite';
import type { Binding, Bindings } from './bindings';
import { code, expression } from './code';
import { usesThis } from './decide';
import type { GeneratorNode } from './model';

export class Renaming {
	constructor(
		private readonly project: Project,
		private readonly scope: Bindings,
		private readonly f: GeneratorNode,
		private readonly renamed: ReadonlyMap<Binding, string>,
		private readonly refuse: (at: B.Node, message: string) => void,
	) {}

	/** Reads and writes the locals as the fields they are. */
	write(body: B.Statement[]): void {
		const { f, scope } = this;
		const seen = new Set<B.Node>();
		const walk = (list: B.Statement[]): B.Statement[] =>
			list.flatMap((s) => {
				const before: B.Statement[] = [];
				const copies = new Map<Binding, string>();
				const inner = (root: B.Node, closure: boolean): void =>
					rewrite(root, (n) => {
						// The parts of a taken-apart statement are lists of their own.
						if (n.type === 'BlockStatement' && !closure) {
							n.body = walk(n.body);
							return false;
						}
						if (n.type === 'SwitchCase' && !closure) {
							n.consequent = walk(n.consequent);
							return false;
						}
						if (isFunction(n) && !closure) {
							let made: B.Node = n;
							if (n.type === 'FunctionExpression') {
								if (usesThis(n.body) || n.generator)
									this.refuse(
										n,
										'A function with a this of its own inside a generator has no VBA form: write it as an arrow function',
									);
								made = { ...n, type: 'ArrowFunctionExpression', expression: false } as never;
							}
							inner(made, true);
							seen.add(made);
							return made;
						}
						if (seen.has(n)) return false;
						if (n.type === 'ObjectProperty') n.shorthand = false;
						const b = n.type === 'Identifier' ? scope.of(n) : undefined;
						const name = b && this.renamed.get(b);
						if (!b || name === undefined) return undefined;
						if (!closure || !b.loop || b.fn !== f) return member(self(), name);
						// Each turn of a loop has a variable of its own, which a function made there keeps.
						if (b.uses.some((u) => u.write === 'body' && u.fns[0] !== f) || written(b)) {
							this.refuse(
								n,
								`A function in a loop of a generator that shares the changing variable ${b.name} has no VBA form: declare it before the loop`,
							);
							return undefined;
						}
						let copy = copies.get(b);
						if (copy === undefined) {
							copy = this.project.names.fresh(`${b.name}Now`);
							copies.set(b, copy);
							before.push(...code('const $copy = $value;', { copy, value: member(self(), name) }));
						}
						return id(copy);
					});
				const holder = { type: 'BlockStatement', body: [s] } as unknown as B.BlockStatement;
				if (s.type === 'BlockStatement') s.body = walk(s.body);
				else inner(holder, false);
				return [...before, ...holder.body];
			});
		body.splice(0, body.length, ...walk(body));
	}
}

/** The error of a `catch` is its message, in a field. */
export function caughtMessage(scope: Bindings, clause: B.CatchClause, field: string): boolean {
	const { param } = clause;
	if (param?.type !== 'Identifier') return false;
	const own = scope.of(param);
	const isError = (n: B.Node): boolean => {
		let e = n;
		while (
			e.type === 'TSAsExpression' ||
			e.type === 'TSNonNullExpression' ||
			e.type === 'ParenthesizedExpression' ||
			e.type === 'TSTypeAssertion'
		)
			e = e.expression;
		return e.type === 'Identifier' && e.name === param.name && scope.of(e) === own;
	};
	const message = (): B.Expression => member(self(), field);
	rewrite(clause.body, (n, parent, key) => {
		if (n.type === 'ThrowStatement' && isError(n.argument))
			return { ...n, argument: expression('new Error($message)', { message: message() }) };
		if (n.type === 'MemberExpression' && !n.computed && isError(n.object)) {
			const name = keyNameOf(n);
			if (name === 'message') return message();
			if (name === 'name') return expression("'Error'");
		}
		if (
			n.type === 'BinaryExpression' &&
			n.operator === 'instanceof' &&
			isError(n.left) &&
			n.right.type === 'Identifier' &&
			n.right.name === 'Error'
		)
			return expression('true');
		const isName =
			(key === 'property' || key === 'key') && !(parent as { computed?: true }).computed;
		return n.type === 'Identifier' && !isName && isError(n) ? message() : undefined;
	});
	return true;
}

const written = (b: Binding): boolean => b.uses.some((u) => u.write === 'body');

const keyNameOf = (n: B.MemberExpression): string | null =>
	n.property.type === 'Identifier' ? n.property.name : null;
