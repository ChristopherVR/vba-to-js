// `{ test, text }` where the type has `test(value: string): boolean`: a literal whose method is a
// function that it is given, a parameter or what a call gives. A class of VBA has methods only by
// their text, so the literal gets one that calls the function.
import type * as B from '@babel/types';
import type { Project } from './files';
import { nameOf } from './name-index';
import { membersOf } from './object-members';
import {
	block,
	call,
	copyOf,
	find,
	giveBack,
	id,
	isFunction,
	keyName,
	member,
	self,
} from './rewrite';

/** Such a method; `given`: the function of the file it calls, whose name it has when it is printed. */
export type GivenMethod = B.ObjectMethod & { given?: string };

const isFunctionName = (program: B.Program, name: string): boolean =>
	find(program, (n): n is B.VariableDeclarator | B.FunctionDeclaration =>
		n.type === 'FunctionDeclaration'
			? n.id?.name === name
			: n.type === 'VariableDeclarator' && nameOf(n.id) === name && !!n.init && isFunction(n.init),
	).length > 0;

/**
 * Writes the methods that a literal of type `t` is given. What is no name is held in a field of its
 * own: the names of these.
 */
export function givenMethods(
	project: Project,
	program: B.Program,
	o: B.ObjectExpression,
	t: B.TSType | null | undefined,
): Set<string> {
	const fields = new Set<string>();
	if (!t || o.properties.some((p) => p.type === 'SpreadElement' || p.computed)) return fields;
	const members = membersOf(project, t);
	o.properties = o.properties.flatMap((p) => {
		if (p.type !== 'ObjectProperty' || isFunction(p.value)) return [p];
		const said = members.find((m) => keyName(m) === keyName(p));
		if (said?.type !== 'TSMethodSignature' || said.optional || said.kind !== 'method') return [p];
		const params = said.parameters.map((x) => copyOf(x));
		if (!params.every((x) => x.type === 'Identifier')) return [p];
		const local = p.value.type === 'Identifier' ? p.value.name : null;
		const name = local ?? project.names.fresh(`${keyName(p)}Given`);
		if (local === null) fields.add(name);
		const passed = params.map((x) => id((x as B.Identifier).name));
		const f = local === null ? member(self(), name) : id(name);
		const method = {
			...{ type: 'ObjectMethod', kind: 'method', key: p.key, computed: false, loc: p.loc },
			...{ params, body: block([giveBack(call(f, passed))]), async: false, generator: false },
			returnType: said.typeAnnotation,
			...(local !== null && isFunctionName(program, local) && { given: local }),
		} as unknown as GivenMethod;
		return local === null ? [{ ...p, key: id(name), shorthand: false }, method] : [method];
	});
	return fields;
}
