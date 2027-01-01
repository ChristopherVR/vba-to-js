// A class used as a value (`const C = Shape`, `make(new.target)`): VBA has classes only by name, in
// `New` and in type tests, so what is left of these after the other passes is refused.
import type * as B from '@babel/types';
import { spanOf } from '../source';
import type { ClassPlace, Project } from './files';
import { find, isFunction, rewrite } from './rewrite';

/** Where a name is that of a class, or no reference at all. */
export function isNamed(parent: B.Node, key: string): boolean {
	if (/^(?:TS(?!As|Satisfies|NonNull|Export)|Import|Export.*Specifier)/.test(parent.type))
		return true;
	if (parent.type === 'NewExpression') return key === 'callee';
	if (parent.type === 'BinaryExpression')
		return parent.operator === 'instanceof' ? key === 'right' : comparesClass(parent);
	if (key === 'property' || key === 'key' || key === 'label')
		return (parent as { computed?: boolean }).computed !== true;
	return key === 'id' || key === 'superClass' || key === 'local' || key === 'implements';
}

/** `x.constructor === Shape` and `new.target === Shape`. */
const comparesClass = (e: B.BinaryExpression): boolean =>
	/^[!=]==?$/.test(e.operator) &&
	find(
		e,
		(n): n is B.MemberExpression | B.MetaProperty =>
			n.type === 'MetaProperty' ||
			(n.type === 'MemberExpression' &&
				n.property.type === 'Identifier' &&
				n.property.name === 'constructor'),
	).length > 0;

export function classValues(project: Project, classes: readonly ClassPlace[]): void {
	const names = new Set(classes.map((c) => c.name));
	for (const { program, bag } of project.files) {
		const local = new Set(
			find(program, (n): n is B.Node => isFunction(n) || n.type === 'VariableDeclarator')
				.flatMap((n) => (isFunction(n) ? (n.params as B.Node[]) : [(n as B.VariableDeclarator).id]))
				.flatMap((p) => find(p, (n): n is B.Identifier => n.type === 'Identifier'))
				.map((n) => n.name),
		);
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'Identifier' || !names.has(n.name) || local.has(n.name) || !parent) return;
			if (isNamed(parent, key)) return;
			bag.error(
				'subset',
				`The class ${n.name} is used as a value, which has no VBA form (VBA names a class only in New and in type tests): pass a function that makes the object`,
				spanOf(n.loc ? n : parent),
			);
		});
	}
}
