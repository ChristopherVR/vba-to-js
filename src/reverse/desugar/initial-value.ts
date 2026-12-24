// The function a field decorator gives back (or the `init` of an accessor's): a private method.
import type * as B from '@babel/types';
import { ANY, annotationOf, valueType } from './annotations';
import type { ClassPlace, Project } from './files';
import { block, call, copyOf, id, keyName, member, self, typed } from './rewrite';

/** `undefined` given on purpose: an argument that is only `undefined` is left out in VBA. */
const NOTHING = {
	type: 'TSAsExpression',
	expression: id('undefined'),
	typeAnnotation: ANY,
} as B.TSAsExpression;

/** Makes `f` a private method that gives a field its first value, and calls it. */
export function initialValue(
	project: Project,
	c: ClassPlace,
	m: B.ClassProperty,
	f: B.FunctionExpression | B.ObjectMethod,
	field = keyName(m) ?? 'field',
): B.Expression {
	const [value, isStatic] = [m.value ?? null, !!m.static];
	const t = annotationOf(m) ?? valueType(value, project);
	const name = project.names.fresh(`${field}Initial`);
	const type = t && { type: 'TSTypeAnnotation', typeAnnotation: copyOf(t) };
	if (type) m.typeAnnotation ??= copyOf(type) as B.TSTypeAnnotation;
	const [p] = f.params.filter((x) => !(x.type === 'Identifier' && x.name === 'this'));
	// A field without a value gives undefined, which only a Variant holds.
	if (p?.type === 'Identifier')
		p.typeAnnotation = (value && type ? copyOf(type) : typed(ANY)) as B.TSTypeAnnotation;
	c.node.body.body.push({
		type: 'ClassMethod',
		kind: 'method',
		key: id(name),
		params: p ? [p] : [],
		body:
			f.body.type === 'BlockStatement'
				? f.body
				: block([{ type: 'ReturnStatement', argument: f.body } as unknown as B.ReturnStatement]),
		static: isStatic,
		accessibility: 'private',
		computed: false,
		...(type && { returnType: type }),
	} as unknown as B.ClassMethod);
	const on = isStatic ? id(c.name) : self();
	return call(member(on, name), p ? [value ?? NOTHING] : []);
}
