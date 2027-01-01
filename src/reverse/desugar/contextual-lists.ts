// A function gets the types of its parameters from the place it stands in: `log` is a `string[]` in
// `const steps: Record<string, (log: string[]) => void> = { a: (log) => { log.push('x'); } }`. The
// passes that follow a list go by what a parameter says itself, so the lists are written there.
import type * as B from '@babel/types';
import { ANY, annotationOf } from './annotations';
import type { Project } from './files';
import { membersOf } from './object-members';
import { typeOfPlace } from './object-places';
import { find, isFunction, keyName, rewrite, typed } from './rewrite';
import { substituted } from './type-parameters';

const nameOf = (t: B.Node | null | undefined): string | null =>
	t?.type === 'TSTypeReference' && t.typeName.type === 'Identifier' ? t.typeName.name : null;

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
		const t = this.functionType(this.placeOf(f, around));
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
		// `new Map<string, Step>([['a', (log) => { ... }]])`
		const [made, all, pair] = around.slice(-3);
		const isEntry =
			pair?.type === 'ArrayExpression' && pair.elements[1] === f && all?.type === 'ArrayExpression';
		if (isEntry && made?.type === 'NewExpression')
			return made.typeParameters?.type === 'TSTypeParameterInstantiation'
				? (made.typeParameters.params[1] ?? null)
				: this.valueOfMap(around.at(-4));
		// `rule.run = (log) => { ... }`, where one member of the program has the name.
		if (parent?.type !== 'AssignmentExpression' || parent.left.type !== 'MemberExpression')
			return null;
		const key = keyName({ key: parent.left.property, computed: parent.left.computed } as never);
		const isField = (n: B.Node): n is B.ClassProperty | B.TSPropertySignature =>
			(n.type === 'ClassProperty' || n.type === 'TSPropertySignature') && keyName(n) === key;
		const found = key === null ? [] : this.project.files.flatMap((x) => find(x.program, isField));
		return found.length === 1 ? annotationOf(found[0]) : null;
	}

	/** `const m: Map<string, Step> = new Map([...])`. */
	private valueOfMap(d: B.Node | undefined): B.TSType | null {
		const t = d?.type === 'VariableDeclarator' ? annotationOf(d.id) : annotationOf(d);
		return nameOf(t) === 'Map'
			? ((t as B.TSTypeReference).typeParameters?.params[1] ?? null)
			: null;
	}

	private functionType(t: B.TSType | null, depth = 0): B.TSFunctionType | null {
		if (!t || depth > 9) return null;
		if (t.type === 'TSFunctionType') return t;
		if (t.type === 'TSParenthesizedType') return this.functionType(t.typeAnnotation, depth + 1);
		if (t.type === 'TSUnionType') {
			const all = t.types.flatMap((x) => this.functionType(x, depth + 1) ?? []);
			return all.length === 1 ? (all[0] as B.TSFunctionType) : null;
		}
		const name = nameOf(t);
		if (name === null) return null;
		const call = membersOf(this.project, t).find((m) => m.type === 'TSCallSignatureDeclaration');
		if (call) return { ...call, type: 'TSFunctionType' } as unknown as B.TSFunctionType;
		const own = this.project.aliasOf(name);
		if (!own) return null;
		const given = (t as B.TSTypeReference).typeParameters?.params ?? [];
		const names = (own.typeParameters?.params ?? []).map((p) =>
			typeof p.name === 'string' ? p.name : (p.name as B.Identifier).name,
		);
		const to = (n: B.Node): B.TSType | undefined => given[names.indexOf(nameOf(n) ?? '')];
		return this.functionType(substituted(own.typeAnnotation, to), depth + 1);
	}

	/** The type of a list that the function may change, or null. */
	private list(t: B.TSType | null, depth = 0): B.TSType | null {
		if (!t || depth > 9) return null;
		const name = nameOf(t);
		const isList = t.type === 'TSArrayType' || name === 'Array';
		if (!isList) {
			const alias = name === null ? null : this.project.aliasNamed(name);
			return alias ? this.list(alias, depth + 1) : null;
		}
		return substituted(t, (n) => (this.open.has(nameOf(n) ?? '') ? ANY : undefined));
	}
}

export function contextualLists(project: Project): void {
	new ContextualLists(project).apply();
}
