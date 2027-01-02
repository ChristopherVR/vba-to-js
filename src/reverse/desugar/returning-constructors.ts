// A constructor that gives another object than the new one, as caches, singletons and functions that
// take their own objects have it: `constructor(s) { if (s instanceof Version) return s; ... }`. In
// VBA `New` always gives the new object, so a static method makes the object or gives the other one:
//
//   static made(s) { const made = new Version(); if (s instanceof Version) return s; ...; return made; }
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { nameOf } from './constructor-bodies';
import type { HandFile, Project } from './files';
import { Receivers } from './receivers';
import {
	bindsThis,
	block,
	call,
	copyOf,
	find,
	giveBack,
	id,
	isFunction,
	keyName,
	member,
	rewrite,
	store,
	variable,
} from './rewrite';

type Class = B.ClassDeclaration | B.ClassExpression;

const isClass = (n: B.Node): n is Class =>
	n.type === 'ClassDeclaration' || n.type === 'ClassExpression';

const constructorOf = (c: Class): B.ClassMethod | undefined =>
	c.body.body.find((m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor');

/** The statements of a function that give something back, without those of functions in it. */
const returns = (f: B.Node): B.ReturnStatement[] =>
	find(
		f,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
		(n) => n === f || (!isFunction(n) && n.type !== 'ClassBody'),
	);

/** What `new` gives in the place of the new object; not what a proxy of it is. */
function givesOther(f: B.ClassMethod): boolean {
	return returns(f.body).some(({ argument }) => {
		const e = argument && plain(argument);
		if (!e || /^(?:ThisExpression|(?:String|Numeric|Boolean|Null)Literal)$/.test(e.type))
			return false;
		return (
			nameOf(e) !== 'undefined' && !(e.type === 'NewExpression' && nameOf(e.callee) === 'Proxy')
		);
	});
}

export function returningConstructors(project: Project): void {
	const found = new Map<B.Node, { c: Class; file: HandFile; init: B.ClassMethod; name: string }>();
	const all = project.files.flatMap((file) =>
		find(file.program, isClass).map((c) => ({ file, c, init: constructorOf(c) })),
	);
	for (const { file, c, init } of all) {
		if (!init || !c.id || !givesOther(init)) continue;
		const { name } = c.id;
		if (c.superClass || all.some((o) => nameOf(o.c.superClass) === name)) {
			project.refuse(
				file,
				init,
				`The constructor of ${name} gives another object than the new one: New always gives the new one in VBA`,
			);
			continue;
		}
		const names = new Set(c.body.body.map((m) => keyName(m)));
		const made = ['made', 'madeBy', 'madeFrom'].find((n) => !names.has(n)) ?? `made${name}`;
		found.set(c, { c, file, init, name: made });
	}
	if (!found.size) return;
	const receivers = new Receivers(project);
	for (const { program } of project.files)
		for (const n of find(program, (x): x is B.NewExpression => x.type === 'NewExpression')) {
			const to = found.get(receivers.of(n) as B.Node);
			if (!to?.c.id) continue;
			const at = call(member(id(to.c.id.name), to.name), n.arguments as B.Expression[]);
			Object.assign(n as B.Node, at, { loc: n.loc ?? null });
		}
	for (const { c, init, name } of found.values()) method(c, init, name);
}

/** Moves the constructor into a static method. */
function method(c: Class, init: B.ClassMethod, name: string): void {
	const taken = new Set(
		find(init, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name),
	);
	const own = ['made', 'self', 'created'].find((n) => !taken.has(n)) ?? 'madeObject';
	const first: B.Statement[] = [];
	const params = init.params.map((p) => {
		if (p.type !== 'TSParameterProperty') return p;
		const at = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
		const key = at as B.Identifier;
		const { accessibility, readonly } = p;
		c.body.body.unshift({
			...{ type: 'ClassProperty', key: id(key.name), value: null, static: false, computed: false },
			...{ typeAnnotation: key.typeAnnotation ?? null, accessibility, readonly },
		} as unknown as B.ClassProperty);
		first.push(store(member(id(own), key.name), id(key.name)) as unknown as B.Statement);
		return p.parameter;
	});
	const { body } = init;
	for (const r of returns(body)) r.argument ??= id(own);
	rewrite(body, (n) => (n.type === 'ThisExpression' ? id(own) : bindsThis(n) ? false : undefined));
	const fresh = { type: 'NewExpression', callee: copyOf(c.id), arguments: [] } as unknown;
	const statements = [
		variable('const', own, fresh as B.NewExpression),
		...first.map((s) => ({ type: 'ExpressionStatement', expression: s }) as unknown as B.Statement),
		...body.body,
		giveBack(id(own)),
	];
	init.params = [];
	init.body = block([]);
	c.body.body.push({
		...{ type: 'ClassMethod', kind: 'method', key: id(name), static: true, computed: false },
		...{ params, body: { ...block(statements), loc: body.loc }, async: false, generator: false },
		loc: init.loc,
	} as unknown as B.ClassMethod);
}
