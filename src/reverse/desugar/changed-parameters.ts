// Which array parameters a function changes, for the caller to see: itself, or through a function or
// a method that it passes them to.
import type * as B from '@babel/types';
import { changesOf } from '../array-changes';
import { annotationOf, isArrayType } from './annotations';
import type { Project } from './files';
import { find, isFunction, keyName } from './rewrite';

/** The identifier of a parameter, without its default. */
export function named(p: B.Node | undefined): B.Identifier | null {
	if (p?.type === 'TSParameterProperty') return named(p.parameter);
	if (p?.type === 'AssignmentPattern') return named(p.left);
	return p?.type === 'Identifier' ? p : null;
}

export class ChangedParameters {
	private readonly known = new Map<B.Identifier, boolean>();
	private readonly methods = new Map<string, B.Function[]>();

	constructor(private readonly project: Project) {
		for (const { program } of project.files)
			for (const m of find(program, isFunction)) {
				if (
					m.type !== 'ClassMethod' &&
					m.type !== 'ObjectMethod' &&
					m.type !== 'ClassPrivateMethod'
				)
					continue;
				const name = keyName(m);
				if (name) this.methods.set(name, [...(this.methods.get(name) ?? []), m]);
			}
	}

	/** Whether a type is an array, by any name, or may be one. */
	isArray(t: B.TSType | null, depth = 0): boolean {
		if (!t || depth > 10) return false;
		if (isArrayType(t)) return true;
		if (t.type === 'TSUnionType') return t.types.some((x) => this.isArray(x, depth + 1));
		if (t.type === 'TSParenthesizedType' || t.type === 'TSTypeOperator')
			return this.isArray(t.typeAnnotation, depth + 1);
		return (
			t.type === 'TSTypeReference' &&
			t.typeName.type === 'Identifier' &&
			this.isArray(this.project.aliasNamed(t.typeName.name), depth + 1)
		);
	}

	/** Whether a type has `null`. */
	isNullable(t: B.TSType | null, depth = 0): boolean {
		if (!t || depth > 10) return false;
		if (t.type === 'TSUnionType') return t.types.some((x) => this.isNullable(x, depth + 1));
		return (
			t.type === 'TSNullKeyword' ||
			(t.type === 'TSTypeReference' &&
				t.typeName.type === 'Identifier' &&
				this.isNullable(this.project.aliasNamed(t.typeName.name), depth + 1))
		);
	}

	/** Whether a parameter holds an array, by its type or its default. */
	holdsArray(p: B.Node): boolean {
		if (p.type === 'TSParameterProperty') return this.holdsArray(p.parameter);
		const type = annotationOf(named(p));
		if (type) return this.isArray(type);
		return p.type === 'AssignmentPattern' && p.right.type === 'ArrayExpression';
	}

	/** The nodes in `root` that change the array `isIt` accepts. */
	in(root: B.Node | readonly B.Node[], isIt: (e: B.Node) => boolean): B.Node[] {
		return changesOf(root, isIt, (call, at, whole) => {
			const { callee } = call;
			if (callee.type === 'Identifier') {
				const fn =
					call.type === 'NewExpression'
						? this.constructorOf(callee.name)
						: this.project.functionNamed(callee.name);
				// (What a function value does is not known.)
				return fn ? this.changed(fn, at) : whole && call.type !== 'NewExpression';
			}
			if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
				return false;
			const { property } = callee;
			const name =
				property.type === 'PrivateName'
					? property.id.name
					: property.type === 'Identifier' && !callee.computed
						? property.name
						: '';
			return (this.methods.get(name) ?? []).some((m) => this.changed(m, at));
		});
	}

	private constructorOf(name: string): B.Function | undefined {
		const place = this.project.classes().find((c) => c.name === name);
		return place?.node.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
	}

	/** Whether a function changes the array it gets at a place. */
	changed(fn: B.Function, at: number): boolean {
		const p = fn.params[at];
		const own = named(p);
		if (!p || !own || !this.holdsArray(p)) return false;
		const known = this.known.get(own);
		if (known !== undefined) return known;
		// (While it is looked at: a function that calls itself.)
		this.known.set(own, false);
		const isIt = (e: B.Node): boolean => e.type === 'Identifier' && e.name === own.name;
		const found = this.in(fn.body, isIt).length > 0;
		this.known.set(own, found);
		return found;
	}
}
