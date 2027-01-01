// Which values are Maps, as their declarations say it. Walking one (`[...m]`, `for (const e of m)`)
// gives pairs of a key and a value, where a list gives its items.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { annotationOf } from '../annotations';
import type { Project } from '../files';
import { find, keyName } from '../rewrite';
import type { Binding } from '../steps/bindings';

const isMapType = (t: B.TSType | null): boolean =>
	t?.type === 'TSTypeReference' &&
	t.typeName.type === 'Identifier' &&
	/^(?:Readonly)?Map$/.test(t.typeName.name);

const makesMap = (e: B.Node | null | undefined): boolean => {
	const at = e && plain(e);
	return (
		at?.type === 'NewExpression' && at.callee.type === 'Identifier' && at.callee.name === 'Map'
	);
};

const isDeclaredMap = (to: B.Node | null | undefined, from?: B.Node | null): boolean =>
	isMapType(annotationOf(to)) || (!annotationOf(to) && makesMap(from));

export class Maps {
	/** The names of fields, and whether each that has the name is a Map. */
	private readonly fields = new Map<string, boolean>();

	constructor(
		project: Project,
		private readonly binding: (e: B.Node) => Binding | null,
	) {
		const note = (key: string | null, isMap: boolean): void => {
			if (key !== null) this.fields.set(key, isMap && this.fields.get(key) !== false);
		};
		for (const { program } of project.files)
			for (const n of find(program, (_): _ is B.Node => true)) {
				if (n.type === 'ClassProperty' || n.type === 'ClassPrivateProperty')
					note(keyName(n), isDeclaredMap(n, n.value));
				else if (n.type === 'TSPropertySignature') note(keyName(n), isDeclaredMap(n));
				else if (n.type === 'TSParameterProperty' && n.parameter.type === 'Identifier')
					note(n.parameter.name, isDeclaredMap(n.parameter));
			}
	}

	is(e: B.Node): boolean {
		const at = plain(e);
		if (makesMap(at)) return true;
		if (at.type === 'MemberExpression')
			return this.fields.get(keyName({ ...at, key: at.property } as B.Node) ?? '') === true;
		const d = at.type === 'Identifier' ? this.binding(at)?.node : null;
		if (d?.type === 'VariableDeclarator') return isDeclaredMap(d.id, d.init);
		return !!d && isDeclaredMap(d.type === 'AssignmentPattern' ? d.left : d);
	}
}
