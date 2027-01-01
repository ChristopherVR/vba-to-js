// A function gets the types of its parameters from the place it stands in: `log` is a `string[]` in
// `const steps: Record<string, (log: string[]) => void> = { a: (log) => { log.push('x'); } }`. The
// passes that follow a list go by what a parameter says itself, so the lists are written there.
import type * as B from '@babel/types';
import { ANY, annotationOf } from './annotations';
import type { Project } from './files';
import { functionType, typeName } from './function-types';
import { typeOfPlace } from './object-places';
import { find, isFunction, keyName, rewrite, typed } from './rewrite';
import { substituted } from './type-parameters';

class ContextualLists {
	/** The names of type parameters, which mean nothing outside what declares them. */
	private readonly open: ReadonlySet<string>;

	constructor(private readonly project: Project) {
		const isParameter = (n: B.Node): n is B.TSTypeParameter => n.type === 'TSTypeParameter';
		this.open = new Set(
			project.files.flatMap(({ program }) =>
				find(program, isParameter).map((p) =>
					typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name,
				),
			),
		);
	}

	apply(): void {
		for (const { program } of this.project.files) this.walk(program, []);
	}

	private walk(n: B.Node, around: readonly B.Node[]): void {
		if (isFunction(n) && n.type !== 'FunctionDeclaration' && n.type !== 'ClassMethod')
			if (n.params.some((p) => p.type === 'Identifier' && !p.typeAnnotation)) this.take(n, around);
		const inside = [...around, n];
		rewrite(n, (c) => {
			this.walk(c, inside);
			return false;
		});
	}

	private take(f: B.Function, around: readonly B.Node[]): void {
		const t = functionType(this.project, this.placeOf(f, around));
		if (!t) return;
		f.params.forEach((p, i) => {
			const from = t.parameters[i];
			if (p.type !== 'Identifier' || p.typeAnnotation || from?.type !== 'Identifier') return;
			const list = this.list(annotationOf(from));
			if (list) p.typeAnnotation = typed(list);
		});
	}

	private placeOf(f: B.Function, around: readonly B.Node[]): B.TSType | null {
		const parent = around.at(-1);
		if (f.type === 'ObjectMethod') {
			if (parent?.type !== 'ObjectExpression' || f.kind !== 'method') return null;
			const property = { type: 'ObjectProperty', key: f.key, computed: f.computed } as B.Node;
			return typeOfPlace(this.project, f, [...around, property]);
		}
		const own = typeOfPlace(this.project, f, around);
		if (own) return own;
		// `rule.run = (log) => { ... }`, where one member of the program has the name.
		if (parent?.type !== 'AssignmentExpression' || parent.left.type !== 'MemberExpression')
			return null;
		const key = keyName({ key: parent.left.property, computed: parent.left.computed } as never);
		const isField = (n: B.Node): n is B.ClassProperty | B.TSPropertySignature =>
			(n.type === 'ClassProperty' || n.type === 'TSPropertySignature') && keyName(n) === key;
		const found = key === null ? [] : this.project.files.flatMap((x) => find(x.program, isField));
		return found.length === 1 ? annotationOf(found[0]) : null;
	}

	/** The type of a list that the function may change, or null. */
	private list(t: B.TSType | null, depth = 0): B.TSType | null {
		if (!t || depth > 9) return null;
		const name = typeName(t);
		const isList = t.type === 'TSArrayType' || name === 'Array';
		if (!isList) {
			const alias = name === null ? null : this.project.aliasNamed(name);
			return alias ? this.list(alias, depth + 1) : null;
		}
		return substituted(t, (n) => (this.open.has(typeName(n) ?? '') ? ANY : undefined));
	}
}

export function contextualLists(project: Project): void {
	new ContextualLists(project).apply();
}
