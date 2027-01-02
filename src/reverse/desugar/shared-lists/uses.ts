// Plain JavaScript says nowhere what `cache[key]` or `node.kids` is. Where the values that reach such a
// place are shared lists, the use says so: `(cache[key] as SharedList<any>).push(x)`.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { nameOf } from '../name-index';
import { find, keyName } from '../rewrite';
import type { Places } from './places';
import type { ListTypes } from './types';

/** Methods that texts have not. */
const ONLY_LISTS =
	/^(?:push|unshift|splice|pop|shift|sort|reverse|fill|map|filter|some|every|find|findIndex|forEach|reduce|reduceRight|flatMap|join)$/;

/** Gives the lists that a file reads from fields, items and calls their type. */
export function sayUses(program: B.Program, places: Places, types: ListTypes): void {
	const changes: (() => void)[] = [];
	/** `isList`: nothing but a list is used like this. */
	const said = (e: B.Node, isList: boolean): B.Expression | null => {
		const at = plain(e);
		const isRead =
			/^(?:(?:Optional)?(?:Member|Call)|Conditional|Logical|Assignment)Expression$/.test(at.type);
		// (A variable that holds nothing else has its type where it is declared.)
		const isOpen = at.type === 'Identifier' && isList && !places.isTyped(at);
		if (!isRead && !isOpen) return null;
		const { root } = places.of(e);
		// (`cur[key]` may be an object in another turn of a loop, which has no `push`.)
		if ((root.isMixed || root.isObject) && !isList) return null;
		if (!types.isShared(root) || root.made.has(plain(e))) return null;
		return {
			type: 'TSAsExpression',
			expression: e,
			typeAnnotation: types.list(root),
			loc: e.loc,
		} as unknown as B.TSAsExpression;
	};
	const put = <K extends string>(n: Record<K, B.Node>, key: K, isList = false): void => {
		const made = said(n[key], isList);
		if (made) changes.push(() => (n[key] = made));
	};
	for (const n of find(program, (_): _ is B.Node => true))
		switch (n.type) {
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				put(
					n,
					'object',
					!n.computed && ONLY_LISTS.test(keyName({ key: n.property } as unknown as B.Node) ?? ''),
				);
				break;
			case 'AssignmentExpression':
				// (`c.hooks.length = 0`)
				if (n.left.type === 'MemberExpression' && !n.left.computed)
					if (nameOf(n.left.property) === 'length') put(n.left, 'object', true);
				break;
			case 'UpdateExpression':
				if (n.argument.type === 'MemberExpression' && !n.argument.computed)
					if (nameOf(n.argument.property) === 'length') put(n.argument, 'object', true);
				break;
			case 'SpreadElement':
				put(n, 'argument');
				break;
			case 'ForOfStatement':
				put(n, 'right');
				break;
			case 'CallExpression':
				if (n.arguments[0]) put(n.arguments as unknown as Record<'0', B.Node>, '0');
		}
	for (const change of changes) change();
}
