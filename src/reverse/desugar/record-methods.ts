// `{ run(n) { return n; } }` where the type of the place has `run: (n: number) => number`: the field
// holds a function, so the method is written as one. A method that asks for `this` gets the object by
// a name: `(() => { const self: Task = { ..., run: (n) => self.size * n }; return self; })()`.
import type * as B from '@babel/types';
import type { Project } from './files';
import { membersOf } from './object-members';
import { typeOfPlace } from './object-places';
import { copyOf, find, giveBack, id, isFunction, keyName, rewrite, variable } from './rewrite';

/** The uses of the object in a method: not those of a function inside it that has its own. */
const selves = (body: B.Node): B.ThisExpression[] =>
	find(
		body,
		(n): n is B.ThisExpression => n.type === 'ThisExpression',
		(n) => !(isFunction(n) && n.type !== 'ArrowFunctionExpression') && n.type !== 'ClassBody',
	);

export function recordMethods(project: Project): void {
	for (const { program } of project.files) {
		const made = new Map<B.Node, B.Node>();
		const walk = (n: B.Node, around: readonly B.Node[]): void => {
			if (n.type === 'ObjectExpression') {
				const next = plainFields(project, n, around);
				if (next) made.set(n, next);
			}
			const inside = [...around, n];
			rewrite(n, (c) => {
				walk(c, inside);
				return false;
			});
		};
		walk(program, []);
		rewrite(program, (n) => {
			const next = made.get(n);
			// (What stands for it has the literal in it.)
			made.delete(n);
			return next;
		});
	}
}

/** Writes the methods as fields; gives what stands for the literal when they need its object. */
function plainFields(
	project: Project,
	o: B.ObjectExpression,
	around: readonly B.Node[],
): B.Expression | null {
	const isMethod = (p: B.Node): p is B.ObjectMethod =>
		p.type === 'ObjectMethod' && p.kind === 'method' && !p.computed && !p.generator;
	if (!o.properties.some(isMethod)) return null;
	const t = typeOfPlace(project, o, around);
	const fields = new Set(
		membersOf(project, t).flatMap((m) => (m.type === 'TSPropertySignature' ? [keyName(m)] : [])),
	);
	let self: B.Identifier | null = null;
	o.properties = o.properties.map((p) => {
		if (!isMethod(p) || !fields.has(keyName(p))) return p;
		const own = selves(p.body);
		if (own.length) self ??= id(project.names.fresh('self'));
		const { name } = self ?? { name: '' };
		for (const n of own) Object.assign(n, { type: 'Identifier', name });
		const value = {
			type: 'ArrowFunctionExpression',
			...{ params: p.params, body: p.body, async: p.async, returnType: p.returnType ?? null },
			...{ expression: false, loc: p.loc },
		} as unknown as B.ArrowFunctionExpression;
		return { type: 'ObjectProperty', key: p.key, value, loc: p.loc } as B.ObjectProperty;
	});
	if (!self || !t) return null;
	const { name } = self as B.Identifier;
	return {
		type: 'CallExpression',
		callee: {
			type: 'ArrowFunctionExpression',
			params: [],
			body: {
				type: 'BlockStatement',
				body: [variable('const', name, o, copyOf(t)), giveBack(id(name))],
				directives: [],
			},
			returnType: { type: 'TSTypeAnnotation', typeAnnotation: copyOf(t) },
		},
		arguments: [],
		loc: o.loc,
	} as unknown as B.CallExpression;
}
