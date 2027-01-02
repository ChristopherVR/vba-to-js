// Classes whose objects get fields under names that only the running program knows:
//
//   constructor(row) { for (const key in row) this[key] = row[key]; }
//
// An object of a VBA class has the members of its class and no more, so such a class gets a field
// that holds the others in a Dictionary. The support module looks there where a name is no member
// (support-others.ts).
import type * as B from '@babel/types';
import { ANY } from './annotations';
import { fillsUnknown } from './assigned-fields';
import type { ClassOrigin } from './class-origin';
import type { Project } from './files';
import { storesKeys, unknownKeys } from './keyed-fields';
import { isMember, memberName } from './methods';
import { find, keyName, self, typed } from './rewrite';
import { support } from './support-call';

export function openClasses(project: Project): void {
	const classes = project.classes();
	const byName = new Map(classes.map((c) => [c.name, c.node]));
	const baseOf = (c: B.ClassDeclaration): B.ClassDeclaration | undefined =>
		c.superClass?.type === 'Identifier' ? byName.get(c.superClass.name) : undefined;
	const open = new Set<B.ClassDeclaration>();
	for (const { node, file } of classes)
		if (
			node.body.body.some(
				(m) =>
					!isStatic(m) &&
					mayBeOpen(node, m, file.untyped) &&
					(unknownKeys(m, file.program) || fillsUnknown(m)),
			)
		)
			open.add(node);
	if (!open.size) return;
	for (const { node, file } of classes) if (open.has(node)) keepPlaces(node, file.program);
	const name = project.names.fresh('OtherFields');
	for (const { node } of classes) {
		const line: B.ClassDeclaration[] = [];
		for (let at: B.ClassDeclaration | undefined = node; at && !line.includes(at); at = baseOf(at))
			line.push(at);
		if (!line.some((c) => open.has(c))) continue;
		// (`this[0]` is an item there.)
		const top = line.at(-1)?.superClass;
		if (top?.type === 'Identifier' && COLLECTION.test(top.name)) continue;
		(node.body as ClassOrigin).others = name;
		// (One that extends another open class has the field of that.)
		if (!open.has(node) || line.slice(1).some((c) => open.has(c))) continue;
		if (node.body.body.some((m) => keyName(m) === name)) continue;
		node.body.body.unshift({
			...{ type: 'ClassProperty', static: false, computed: false, unlisted: true },
			...{ key: { type: 'Identifier', name }, value: null },
			typeAnnotation: typed(ANY),
		} as unknown as B.ClassProperty);
	}
}

/**
 * `this.id = next` after such a loop in the constructor: it is stored by its name too, which keeps
 * its place behind the fields of the loop.
 */
function keepPlaces(c: B.ClassDeclaration, program: B.Program): void {
	const made = c.body.body.find(
		(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
	);
	const list = made?.body.body ?? [];
	const at = list.findIndex((s) => (storesKeys(s) && unknownKeys(s, program)) || fillsUnknown(s));
	if (at < 0) return;
	for (const s of list.slice(at + 1)) {
		const e = s.type === 'ExpressionStatement' ? s.expression : null;
		if (e?.type !== 'AssignmentExpression' || e.operator !== '=' || !isMember(e.left)) continue;
		const name = memberName(e.left);
		if (e.left.object.type !== 'ThisExpression' || e.left.computed || !name) continue;
		const key = { type: 'StringLiteral', value: name } as B.StringLiteral;
		const stored = support('SetMember', [self(), key, e.right]);
		(s as B.ExpressionStatement).expression = Object.assign(stored, { loc: e.loc ?? null });
	}
}

const COLLECTION = /^(?:Array|Map|Set|WeakMap|WeakSet)$/;

/** Whether a name may be of no member of the class: the types of TypeScript tell where not. */
const mayBeOpen = (c: B.ClassDeclaration, m: B.Node, untyped: boolean | undefined): boolean =>
	!!untyped ||
	c.body.body.some((x) => x.type === 'TSIndexSignature') ||
	find(m, (x): x is B.Node => x.type === 'TSAnyKeyword').length > 0;

const isStatic = (m: B.Node): boolean => !!(m as B.ClassMethod).static;
