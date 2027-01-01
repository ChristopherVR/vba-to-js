// `get email() { ... }` with `set email(v: string)`: TypeScript gives the two one type when only one
// of them says it, and the Property Get and Property Let of VBA must have the same. An accessor
// that takes more than it gives (`set size(v: number | string)`) has a Variant for both.
import type * as B from '@babel/types';
import type { Project } from './files';
import { find, keyName, typed } from './rewrite';

type Accessor = B.ClassMethod | B.ClassPrivateMethod | B.ObjectMethod;

const isStatic = (m: Accessor): boolean => m.type !== 'ObjectMethod' && !!m.static;

/** A type without the places it was written at. */
const shape = (t: B.Node): string =>
	JSON.stringify(t, (key, value: unknown) =>
		/^(?:loc|start|end|extra|range|\w+Comments)$/.test(key) ? undefined : value,
	);

const annotation = (a: B.Node | null | undefined): B.TSTypeAnnotation | null =>
	a?.type === 'TSTypeAnnotation' ? a : null;

export function accessorTypes(project: Project): void {
	const isHolder = (n: B.Node): n is B.ClassBody | B.ObjectExpression =>
		n.type === 'ClassBody' || n.type === 'ObjectExpression';
	for (const { program } of project.files)
		for (const holder of find(program, isHolder)) {
			const members: readonly B.Node[] =
				holder.type === 'ClassBody' ? holder.body : holder.properties;
			const accessors = members.filter(
				(m): m is Accessor =>
					((m.type === 'ClassMethod' || m.type === 'ObjectMethod') && !m.computed) ||
					m.type === 'ClassPrivateMethod',
			);
			for (const get of accessors) {
				if (get.kind !== 'get') continue;
				const set = accessors.find(
					(m) =>
						m.kind === 'set' &&
						m.type === get.type &&
						isStatic(m) === isStatic(get) &&
						keyName(m) === keyName(get),
				);
				const param = set?.params[0];
				if (param?.type === 'Identifier') match(get, param);
			}
		}
}

function match(get: Accessor, param: B.Identifier): void {
	const gives = annotation(get.returnType);
	const takes = annotation(param.typeAnnotation);
	if (!gives && takes) get.returnType = structuredClone(takes);
	else if (gives && !takes) param.typeAnnotation = structuredClone(gives);
	else if (gives && takes && shape(gives.typeAnnotation) !== shape(takes.typeAnnotation)) {
		get.returnType = typed({ type: 'TSAnyKeyword' } as B.TSAnyKeyword);
		param.typeAnnotation = typed({ type: 'TSAnyKeyword' } as B.TSAnyKeyword);
	}
}
