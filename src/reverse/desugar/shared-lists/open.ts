// Writes what the program asks of a shared list as asked of the array in it: `list.items.push(1)`,
// `for (const x of list.items)`, so that every later pass sees an array.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { find, id, isFunction, keyName } from '../rewrite';
import { keyword, listOf, support } from '../support-call';
import { FIELD } from './field';

/** The part of the static types that says which class an expression is of. */
interface Classes {
	of(e: B.Node): unknown;
	classOf(t: never): { readonly name: string } | null | undefined;
}

type Member = B.MemberExpression | B.OptionalMemberExpression;

/** Functions of TypeScript that walk what they are given first. */
const WALK = /^(?:Array\.from|Promise\.all|Object\.fromEntries)$/;

/** Methods that only an array has, which walk it here. */
const ONLY_LISTS =
	/^(?:map|filter|some|every|find|findIndex|findLast|findLastIndex|reduce|reduceRight|flatMap)$/;

/** `xs.filter(f)`, which is an array whatever `xs` is. */
const isMade = (e: B.Node): boolean =>
	e.type === 'CallExpression' &&
	e.callee.type === 'MemberExpression' &&
	/^(?:map|filter|flatMap|slice|concat|sort|reverse|flat|splice|split|toSorted|toReversed)$/.test(
		keyName({ key: e.callee.property } as unknown as B.Node) ?? '',
	);

export function openLists(programs: readonly B.Program[], types: Classes, name: string): void {
	const isList = (e: B.Node): boolean =>
		[e, plain(e)].some(
			(x) => types.classOf(types.of(x) as never)?.name.toLowerCase() === name.toLowerCase(),
		);
	const inside = (e: B.Node, optional: boolean): B.Expression =>
		({
			type: optional ? 'OptionalMemberExpression' : 'MemberExpression',
			object: e,
			property: id(FIELD),
			computed: false,
			...(optional && { optional: true }),
			loc: e.loc,
		}) as unknown as B.Expression;
	const changes: (() => void)[] = [];
	const own = new Set(
		programs.flatMap((p) =>
			find(p, (n): n is B.Node => /^(?:Class|Object)(?:Method|Property)$/.test(n.type)).flatMap(
				(m) => ('value' in m && !(m.value && isFunction(m.value as B.Node)) ? [] : [keyName(m)]),
			),
		),
	);
	// (`n.filter` that is not called is a field of the program.)
	const called = new Set<B.Node>(
		programs.flatMap((p) =>
			find(p, (n): n is B.CallExpression => n.type === 'CallExpression').map((c) => c.callee),
		),
	);
	/** `todos.map(f)` of a value that nothing says the type of: it may be such a list. */
	const isOpen = (m: Member): boolean =>
		called.has(m) &&
		!m.computed &&
		m.property.type === 'Identifier' &&
		ONLY_LISTS.test(m.property.name) &&
		!own.has(m.property.name) &&
		!isList(m.object) &&
		!isMade(plain(m.object)) &&
		!types.of(plain(m.object));
	for (const program of programs)
		for (const n of find(program, (_): _ is B.Node => true)) {
			if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
				const m: Member = n;
				if (m.type === 'MemberExpression' && isOpen(m)) {
					changes.push(() => {
						m.object = support('ItemsOf', [m.object], listOf(keyword('Any')));
					});
					continue;
				}
				if (isField(m) || !isList(m.object)) continue;
				const optional = m.type === 'OptionalMemberExpression' && m.optional;
				changes.push(() => {
					m.object = inside(m.object, optional);
					if (optional) m.optional = false;
				});
			} else if (n.type === 'SpreadElement') {
				if (isList(n.argument)) changes.push(() => (n.argument = inside(n.argument, false)));
			} else if (n.type === 'ForOfStatement') {
				if (isList(n.right)) changes.push(() => (n.right = inside(n.right, false)));
			} else if (n.type === 'CallExpression' || n.type === 'NewExpression') {
				const [first] = n.arguments;
				if (first && walks(n) && isList(first))
					changes.push(() => (n.arguments[0] = inside(first, false)));
			}
		}
	for (const change of changes) change();
}

const isField = (m: Member): boolean =>
	!m.computed && m.property.type === 'Identifier' && m.property.name === FIELD;

function walks(n: B.CallExpression | B.NewExpression): boolean {
	const c = n.callee;
	if (n.type === 'NewExpression') return c.type === 'Identifier' && /^(?:Map|Set)$/.test(c.name);
	if (c.type !== 'MemberExpression' || c.object.type !== 'Identifier') return false;
	return c.property.type === 'Identifier' && WALK.test(`${c.object.name}.${c.property.name}`);
}
