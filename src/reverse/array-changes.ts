// What changes the items of an array that a variable holds: a store into it, a method such as `push`,
// or a call that gets it and changes it.
import type * as B from '@babel/types';
import { visitAll } from './function-shape';

const CHANGES = /^(?:push|pop|shift|unshift|reverse|splice|fill|sort|copyWithin)$/;

type Call = B.CallExpression | B.OptionalCallExpression | B.NewExpression;

/** The expression inside parentheses and assertions. */
export function plain(e: B.Node): B.Node {
	return e.type === 'TSNonNullExpression' ||
		e.type === 'ParenthesizedExpression' ||
		e.type === 'TSAsExpression' ||
		e.type === 'TSSatisfiesExpression'
		? plain(e.expression)
		: e;
}

const isMember = (e: B.Node): e is B.MemberExpression | B.OptionalMemberExpression =>
	e.type === 'MemberExpression' || e.type === 'OptionalMemberExpression';

/** The array that `rows[0][1]` is an item of, at any depth. */
function holder(e: B.Node): B.Node {
	const own = plain(e);
	return isMember(own) && own.computed ? holder(own.object) : own;
}

/** The places that an assignment to `p` stores into. */
export function places(p: B.Node | null): B.Node[] {
	if (!p) return [];
	switch (p.type) {
		case 'ArrayPattern':
			return p.elements.flatMap(places);
		case 'ObjectPattern':
			return p.properties.flatMap((x) => places(x.type === 'RestElement' ? x : x.value));
		case 'AssignmentPattern':
			return places(p.left);
		case 'RestElement':
			return places(p.argument);
		default:
			return [plain(p)];
	}
}

/** The places a node gives a value, if it is an assignment of any form. */
export function stored(n: B.Node): B.Node[] {
	switch (n.type) {
		case 'AssignmentExpression':
			return places(n.left);
		case 'UpdateExpression':
			return [plain(n.argument)];
		case 'UnaryExpression':
			return n.operator === 'delete' ? [plain(n.argument)] : [];
		case 'ForOfStatement':
		case 'ForInStatement':
			return n.left.type === 'VariableDeclaration' ? [] : places(n.left);
		default:
			return [];
	}
}

/**
 * The nodes in `root` that change the array `isIt` accepts. `passed` tells whether a call changes the
 * argument at a place, which holds the array or one of its items.
 */
export function changesOf(
	root: B.Node | readonly B.Node[],
	isIt: (e: B.Node) => boolean,
	passed: (call: Call, at: number, whole: boolean) => boolean,
): B.Node[] {
	const out: B.Node[] = [];
	const isItem = (e: B.Node): boolean =>
		isMember(e) &&
		(e.computed || (e.property.type === 'Identifier' && e.property.name === 'length')) &&
		isIt(holder(e.object));
	visitAll(root, (n) => {
		if (stored(n).some(isItem)) out.push(n);
		if (
			n.type !== 'CallExpression' &&
			n.type !== 'OptionalCallExpression' &&
			n.type !== 'NewExpression'
		)
			return;
		const { callee } = n;
		const { property } = isMember(callee) ? callee : { property: null };
		if (
			(isMember(callee) &&
				property?.type === 'Identifier' &&
				CHANGES.test(property.name) &&
				isIt(holder(callee.object))) ||
			n.arguments.some((a, i) => isIt(holder(a)) && passed(n, i, isIt(plain(a))))
		)
			out.push(n);
	});
	return out;
}
