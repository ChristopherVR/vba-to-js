// The async functions and methods of a project, and which of its calls reach them. A call is marked
// with the key of what it calls, since copies of a body must keep the mark.
import type * as B from '@babel/types';
import { declared, moduleName, type HandFile, type Project } from './files';
import { find, isFunction, isNode, keyName } from './rewrite';
import { ownAwaits } from './suspend-shape';
import { patternNames } from './steps/bindings';

/** A top-level function, or a method by its name. */
export interface Routine {
	readonly key: string;
	readonly name: string;
	readonly file: HandFile;
	/** The declaration, or every method of that name. */
	readonly nodes: B.Function[];
	readonly async: boolean;
	/** What its promise gives, or what it returns. */
	readonly gives: B.TSType | null;
}

type Marked = B.Node & { target?: string; waited?: string };

/** The routine a call was marked with. */
export const targetOf = (n: B.Node): string | undefined => (n as Marked).target;

/** The routine a call runs to its end, so that it gives the value and no promise. */
export const waitedOf = (n: B.Node): string | undefined => (n as Marked).waited;

/** A call of the form of a routine that gives its value (`waited`), or one already written. */
export function unmark(n: B.Node, waited = false): void {
	const m = n as Marked;
	if (waited && m.target !== undefined) m.waited = m.target;
	delete m.target;
}

/** `T` of `Promise<T>`; null for another type. */
export function promised(t: B.TSType | null | undefined): B.TSType | null {
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	if (!/^Promise(?:Like)?$/.test(t.typeName.name)) return null;
	return t.typeParameters?.params[0] ?? null;
}

export const returned = (f: B.Node): B.TSType | null => {
	const { returnType } = f as { returnType?: B.Node | null };
	return returnType?.type === 'TSTypeAnnotation' ? returnType.typeAnnotation : null;
};

/** Methods of the library that a method of a class can be mistaken for. */
const LIBRARY = new Set(
	(
		'get set has delete add clear push pop shift map filter forEach find keys values entries join ' +
		'slice splice then catch finally apply call bind test exec replace split text json'
	).split(' '),
);

export class AsyncNames {
	readonly routines = new Map<string, Routine>();

	constructor(private readonly project: Project) {
		for (const file of project.files) this.functions(file);
		this.methods();
		for (const file of project.files) this.readTypes(file);
		for (const file of project.files) this.mark(file);
	}

	/** Whether a routine goes on after its caller does: it awaits, or returns a call that does. */
	suspends(key: string, seen: Set<string> = new Set()): boolean {
		const r = this.routines.get(key);
		if (!r?.async || seen.has(key)) return false;
		seen.add(key);
		return r.nodes.some(
			(n) =>
				ownAwaits((n as B.FunctionDeclaration).body).length > 0 ||
				find(n, isNode as (x: B.Node) => x is B.Node).some((c) => {
					const target = targetOf(c);
					return target !== undefined && this.suspends(target, seen);
				}),
		);
	}

	private functions(file: HandFile): void {
		for (const s of file.program.body) {
			const d = declared(s);
			if (d.type !== 'FunctionDeclaration' || !d.id || d.generator) continue;
			const type = returned(d);
			const key = `${moduleName(file.fileName)}#${d.id.name}`;
			this.routines.set(key, {
				key,
				name: d.id.name,
				file,
				nodes: [d],
				async: d.async,
				gives: promised(type) ?? (d.async ? null : type),
			});
		}
	}

	private methods(): void {
		const all = new Map<string, { file: HandFile; node: B.ClassMethod }[]>();
		for (const { file, node } of this.project.classes())
			for (const m of node.body.body) {
				const name = keyName(m);
				if (m.type !== 'ClassMethod' || m.kind !== 'method' || !name || m.generator) continue;
				all.set(name, [...(all.get(name) ?? []), { file, node: m }]);
			}
		for (const [name, found] of all) {
			if (!found.some(({ node }) => node.async)) continue;
			const [first] = found as [{ file: HandFile; node: B.ClassMethod }];
			const other = found.find(({ node }) => !node.async && !node.abstract);
			if (other) {
				other.file.bag.error(
					'subset',
					`The method ${name} is asynchronous in one class and not in another, which has no VBA form beside promises: make both async`,
					locate(other.node),
				);
			}
			const key = `.${name}`;
			const gives = found.map(({ node }) => promised(returned(node))).find(Boolean) ?? null;
			this.routines.set(key, {
				key,
				name,
				file: first.file,
				nodes: found.map(({ node }) => node),
				async: true,
				gives,
			});
		}
	}

	/** Whether `x.name` is a method of a class of the program: one of the library may have the name. */
	private isOwnMethod(file: HandFile, callee: B.MemberExpression, name: string): boolean {
		if (!this.routines.has(`.${name}`)) return false;
		const { object } = callee;
		if (object.type === 'ThisExpression' || !LIBRARY.has(name)) return true;
		const type = this.typeOf(object);
		if (type === undefined)
			file.bag.error(
				'subset',
				`Whether ${name} here is the asynchronous method of a class cannot be told: give the object a type`,
				locate(callee),
			);
		return type !== undefined && this.classes.has(type);
	}

	/** The name of an object's type, '' for a literal's, undefined when it cannot be told. */
	private typeOf(e: B.Node): string | undefined {
		if (e.type === 'NewExpression') return e.callee.type === 'Identifier' ? e.callee.name : '';
		if (e.type === 'Identifier') return this.variables.get(e.name) ?? undefined;
		if (e.type === 'MemberExpression' && !e.computed && e.property.type === 'Identifier')
			return this.variables.get(e.property.name);
		return /Literal$|^(?:Array|Object)Expression$/.test(e.type) ? '' : undefined;
	}

	/** The types variables, parameters and fields are declared with or made of, by name. */
	private readonly variables = new Map<string, string>();
	private readonly classes = new Set<string>();

	private readTypes({ program }: HandFile): void {
		const named = (t: B.TSType): string =>
			t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' ? t.typeName.name : '';
		find(program, (n): n is B.Node => {
			if (n.type === 'Identifier' && n.typeAnnotation?.type === 'TSTypeAnnotation')
				this.variables.set(n.name, named(n.typeAnnotation.typeAnnotation));
			else if (n.type === 'ClassProperty' && keyName(n)) {
				const t = n.typeAnnotation?.type === 'TSTypeAnnotation' ? n.typeAnnotation : null;
				const type = t ? named(t.typeAnnotation) : n.value ? this.typeOf(n.value) : undefined;
				if (type !== undefined) this.variables.set(keyName(n) as string, type);
			} else if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
				const type = !n.id.typeAnnotation && n.init ? this.typeOf(n.init) : undefined;
				if (type !== undefined) this.variables.set(n.id.name, type);
			} else if ((n.type === 'ClassDeclaration' || n.type === 'TSInterfaceDeclaration') && n.id)
				this.classes.add(n.id.name);
			return false;
		});
	}

	private mark(file: HandFile): void {
		const top = new Map<string, string>();
		for (const s of file.program.body) {
			const d = declared(s);
			if (d.type === 'FunctionDeclaration' && d.id)
				top.set(d.id.name, `${moduleName(file.fileName)}#${d.id.name}`);
			if (s.type !== 'ImportDeclaration') continue;
			for (const i of s.specifiers)
				if (i.type === 'ImportSpecifier' && i.imported.type === 'Identifier')
					top.set(i.local.name, `${moduleName(s.source.value)}#${i.imported.name}`);
		}
		const visit = (n: unknown, hidden: ReadonlySet<string>): void => {
			if (Array.isArray(n)) return n.forEach((x) => visit(x, hidden));
			if (!isNode(n)) return;
			let names = hidden;
			if (isFunction(n)) names = new Set([...hidden, ...locals(n)]);
			if (n.type === 'CallExpression') {
				const { callee } = n as B.CallExpression;
				let key: string | undefined;
				if (callee.type === 'Identifier' && !hidden.has(callee.name)) key = top.get(callee.name);
				if (callee.type === 'MemberExpression' && !callee.computed) {
					const name = (callee.property as B.Identifier).name;
					if (this.isOwnMethod(file, callee, name)) key = `.${name}`;
				}
				if (key !== undefined && this.routines.has(key)) (n as Marked).target = key;
			}
			for (const [k, v] of Object.entries(n))
				if (typeof v === 'object' && k !== 'loc' && !k.endsWith('Comments')) visit(v, names);
		};
		visit(file.program.body, new Set());
	}
}

const locate = (n: B.Node) => {
	const at = n.loc?.start ?? { line: 1, column: 0, index: 0 };
	const place = { line: at.line, column: at.column + 1, offset: at.index };
	return { start: place, end: place };
};

/** The names a function declares, blocks inside included. */
export function locals(f: B.Function): string[] {
	const out: string[] = [];
	const names = (p: B.Node | null | undefined): void => {
		for (const i of patternNames(p)) out.push(i.name);
	};
	for (const p of f.params) names(p);
	find(
		f.body,
		(n): n is B.Node => {
			if (n.type === 'VariableDeclarator') names(n.id);
			if (n.type === 'FunctionDeclaration' && n.id) out.push(n.id.name);
			return false;
		},
		(n) => !isFunction(n),
	);
	return out;
}
