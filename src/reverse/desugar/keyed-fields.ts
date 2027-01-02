// Fields that a class stores under a name worked out: `for (const k in defaults) this[k] = ...`. Where
// the names are written down somewhere (the keys of `defaults`, a list of texts), they are known.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { find, isFunction, keyName } from './rewrite';

const isStore = (n: B.Node): n is B.AssignmentExpression => {
	if (n.type !== 'AssignmentExpression') return false;
	const to = plain(n.left);
	return to.type === 'MemberExpression' && to.computed && to.object.type === 'ThisExpression';
};

/** Whether a class stores fields under names worked out. */
export const storesKeys = (c: B.Node): boolean => find(c, isStore).length > 0;

/** The names of the fields that a member of a class stores so, as far as they are written down. */
export const storedKeys = (member: B.Node, program: B.Node): string[] =>
	keysIn(member, program).names;

/** Whether it stores some under names that are written down nowhere. */
export const unknownKeys = (member: B.Node, program: B.Node): boolean =>
	keysIn(member, program).isOpen;

function keysIn(member: B.Node, program: B.Node): { names: string[]; isOpen: boolean } {
	const stores = find(member, isStore);
	if (!stores.length) return { names: [], isOpen: false };
	const given = stores.map(({ left }) => plain((left as B.MemberExpression).property));
	const keys = new Set(given.flatMap((key) => (key.type === 'Identifier' ? [key.name] : [])));
	/** The keys whose names are written down. */
	const told = new Set<string>();
	let at = '';
	const out: string[] = [];
	const from = (list: B.Node | null): void => {
		if (!list) return;
		out.push(...textsOf(list));
		if (isWhole(list)) told.add(at);
	};
	const known = (e: B.Node): B.Node | null => valueOf(e, member) ?? valueOf(e, program);
	const keysOf = (e: B.Node): B.Node | null => {
		const o = known(e);
		return o?.type === 'ObjectExpression' ? o : null;
	};
	/** What a loop or a callback gets one by one: the items of a list, or the keys of an object. */
	const walked = (e: B.Node): void => {
		const list = plain(e);
		const called = list.type === 'CallExpression' ? list : null;
		const callee = called?.callee.type === 'MemberExpression' ? called.callee : null;
		if (called?.arguments[0] && callee?.object.type === 'Identifier') {
			const name = keyName({ key: callee.property } as B.Node);
			if (callee.object.name === 'Object' && name === 'keys') from(keysOf(called.arguments[0]));
			return;
		}
		const items = known(list);
		if (items?.type === 'ArrayExpression') from(items);
	};
	for (const n of find(member, (x): x is B.Node => /^(?:For(?:In|Of)S|Call)/.test(x.type))) {
		if (n.type === 'ForInStatement' || n.type === 'ForOfStatement') {
			const left = n.left.type === 'VariableDeclaration' ? n.left.declarations[0]?.id : n.left;
			if (left?.type !== 'Identifier' || !keys.has(left.name)) continue;
			at = left.name;
			if (n.type === 'ForInStatement') from(keysOf(n.right));
			else walked(n.right);
		} else if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
			const [f] = n.arguments;
			const first = f && isFunction(f) && 'params' in f ? f.params[0] : undefined;
			if (keyName({ key: n.callee.property } as B.Node) !== 'forEach') continue;
			if (first?.type !== 'Identifier' || !keys.has(first.name)) continue;
			at = first.name;
			walked(n.callee.object);
		}
	}
	return {
		names: out.filter((name) => /^[A-Za-z]\w*$/.test(name)),
		isOpen: given.some((key) => !(key.type === 'Identifier' && told.has(key.name))),
	};
}

/** Whether a literal says all its keys or items. */
const isWhole = (e: B.Node): boolean =>
	e.type === 'ObjectExpression'
		? e.properties.every((p) => keyName(p) !== null)
		: e.type === 'ArrayExpression' && e.elements.every((x) => x?.type === 'StringLiteral');

/** The literal that an expression is, or the one that its constant holds. */
function valueOf(e: B.Node, home: B.Node): B.Node | null {
	const at = plain(e);
	if (at.type === 'ObjectExpression' || at.type === 'ArrayExpression') return at;
	if (at.type !== 'Identifier') return null;
	const [d, ...more] = find(
		home,
		(n): n is B.VariableDeclarator =>
			n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.id.name === at.name,
	);
	return d?.init && !more.length ? plain(d.init) : null;
}

/** The keys of an object literal, or the texts in a list. */
const textsOf = (e: B.Node): string[] =>
	e.type === 'ObjectExpression'
		? e.properties.flatMap((p) => keyName(p) ?? [])
		: e.type === 'ArrayExpression'
			? e.elements.flatMap((x) => (x?.type === 'StringLiteral' ? [x.value] : []))
			: [];
