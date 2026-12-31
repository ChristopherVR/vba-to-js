// Writes what the program asks of a shared list as asked of the array in it: `list.items.push(1)`,
// `for (const x of list.items)`, so that every later pass sees an array.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { find, id } from '../rewrite';
import { FIELD } from './field';

/** The part of the static types that says which class an expression is of. */
interface Classes {
	of(e: B.Node): unknown;
	classOf(t: never): { readonly name: string } | null | undefined;
}

type Member = B.MemberExpression | B.OptionalMemberExpression;

/** Functions of TypeScript that walk what they are given first. */
const WALK = /^(?:Array\.from|Promise\.all|Object\.fromEntries)$/;

export function openLists(programs: readonly B.Program[], types: Classes, name: string): void {
	const isList = (e: B.Node): boolean =>
		types.classOf(types.of(plain(e)) as never)?.name.toLowerCase() === name.toLowerCase();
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
	for (const program of programs)
		for (const n of find(program, (_): _ is B.Node => true)) {
			if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
				const m: Member = n;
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
