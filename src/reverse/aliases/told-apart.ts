// Tests whether two arrays are one and the same: `rows[0] === picked`, `rows.indexOf(row)`. VBA
// compares what arrays hold nowhere, and has nothing that tells two names of an array from two arrays.
import type * as B from '@babel/types';
import { find } from '../desugar/rewrite';
import type { StaticTypes } from '../static-types';
import { plain } from './events';

const LOOKS = /^(?:indexOf|lastIndexOf|includes)$/;

export function toldApart(program: B.Program, types: StaticTypes): B.Node[] {
	const isArray = (e: B.Node): boolean => {
		const t = types.of(plain(e));
		return !!t && !t.json && !!(t.list || t.array);
	};
	return find(program, (_): _ is B.Node => true).filter((n) => {
		if (n.type === 'BinaryExpression')
			return /^[!=]==?$/.test(n.operator) && isArray(n.left) && isArray(n.right);
		if (n.type !== 'CallExpression') return false;
		const callee = plain(n.callee);
		const [first] = n.arguments;
		return (
			!!first &&
			callee.type === 'MemberExpression' &&
			callee.property.type === 'Identifier' &&
			LOOKS.test(callee.property.name) &&
			isArray(first)
		);
	});
}
