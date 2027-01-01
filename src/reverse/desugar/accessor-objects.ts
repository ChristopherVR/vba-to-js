// `const sq = (s: number): Shape => ({ get area() { return s * s; } })`: a Dictionary cannot run code,
// so where a literal with an accessor is a `Shape`, every `Shape` is an object of a class.
import type * as B from '@babel/types';
import { isActing, markActing } from '../acting-types';
import { interfaceNamed } from './annotations';
import type { Project } from './files';
import { bodyOf } from './object-members';
import { typeOfPlace } from './object-places';
import { find, rewrite } from './rewrite';

export function accessorObjects(project: Project): void {
	for (const { program } of project.files) {
		const walk = (n: B.Node, around: readonly B.Node[]): void => {
			if (n.type === 'ObjectExpression' && n.properties.some(isAccessor)) {
				const body = bodyOf(project, typeOfPlace(project, n, around));
				if (body && !isActing(body)) markActing(body);
			}
			const inside = [...around, n];
			rewrite(n, (c) => {
				walk(c, inside);
				return false;
			});
		};
		for (const s of program.body) walk(s, [program]);
	}
	relatives(project);
}

const isAccessor = (p: B.ObjectExpression['properties'][number]): boolean =>
	p.type === 'ObjectMethod' && p.kind !== 'method';

/** An interface is of the kind of those it extends, as an object of one is taken for the other. */
function relatives(project: Project): void {
	const pairs = project.files.flatMap(({ program }) =>
		find(
			program,
			(n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration',
		).flatMap((d) =>
			(d.extends ?? []).flatMap(({ expression: e }) => {
				const base = e.type === 'Identifier' ? interfaceNamed(project, e.name) : null;
				return base ? [[d.body, base.body] as const] : [];
			}),
		),
	);
	const acts = (b: B.TSInterfaceBody): boolean => !!(b as { acts?: true }).acts;
	for (let changed = true; changed;) {
		changed = false;
		for (const [a, b] of pairs) {
			if (acts(a) === acts(b)) continue;
			markActing(a);
			markActing(b);
			changed = true;
		}
	}
}
