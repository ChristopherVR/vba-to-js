// The type that the place of an object literal gives it: `{ now: () => 5 }` is a `Clock` in
// `const c: Clock = ...`, as an argument, in a field and inside another literal whose type says so.
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import { declared, type Project } from './files';
import { functionType, typeName } from './function-types';
import { membersOf, methodNames } from './object-members';
import {
	argumentType,
	heldType,
	itemOf,
	madeType,
	parameterType,
	present,
	storedType,
	valueOf,
	type Around,
} from './place-types';
import { find, isFunction, keyName } from './rewrite';

/** The type a declaration, a cast or the function around it gives a literal. */
function said(project: Project, o: B.Node, around: Around): B.TSType | null {
	const parent = around.at(-1);
	if (parent?.type === 'VariableDeclarator') return annotationOf(parent.id);
	const last = [...around].reverse().find(isFunction);
	const returned =
		parent?.type === 'ReturnStatement' ||
		(last?.type === 'ArrowFunctionExpression' && last.body === o);
	if (returned && last?.returnType?.type === 'TSTypeAnnotation')
		return last.returnType.typeAnnotation.type === 'TSTypePredicate'
			? null
			: last.returnType.typeAnnotation;
	if (parent?.type === 'TSAsExpression' || parent?.type === 'TSSatisfiesExpression')
		return parent.typeAnnotation;
	if (parent?.type === 'CallExpression' && parent.callee.type === 'Identifier') {
		const params = project.functionNamed(parent.callee.name)?.params;
		return params ? argumentType(params, parent.arguments.indexOf(o as B.Expression)) : null;
	}
	return null;
}

/** The parameters of what a call with the literal `o` runs, when only one thing can be meant. */
function parametersOf(
	project: Project,
	e: B.CallExpression | B.NewExpression,
	o: B.Node,
): readonly B.Node[] | null {
	const { callee: c } = e;
	if (c.type === 'Identifier') {
		if (e.type === 'NewExpression') {
			const cls = project.classes().find((x) => x.name === c.name);
			const init = cls?.node.body.body.find(
				(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
			);
			return init?.params ?? null;
		}
		for (const { program } of project.files)
			for (const s of program.body) {
				const d = declared(s);
				if (d.type !== 'VariableDeclaration') continue;
				for (const { id, init } of d.declarations)
					if (id.type === 'Identifier' && id.name === c.name && init && isFunction(init))
						return init.params;
			}
		return null;
	}
	if (c.type !== 'MemberExpression' || c.computed) return null;
	const name = keyName({ key: c.property } as B.Node);
	const found = project
		.classes()
		.flatMap(({ node }) => node.body.body)
		.filter((m): m is B.ClassMethod => m.type === 'ClassMethod' && keyName(m) === name);
	if (found.length < 2) return found[0]?.params ?? null;
	// Of methods with one name, the one that takes an object with these properties.
	const at = e.arguments.indexOf(o as B.Expression);
	const keys = o.type === 'ObjectExpression' ? o.properties.map(keyName) : [];
	const fits = found.filter(({ params }) => {
		const names = new Set(membersOf(project, present(parameterType(params[at]))).map(keyName));
		return names.size > 0 && keys.every((k) => k !== null && names.has(k));
	});
	return fits.length === 1 ? (fits[0] as B.ClassMethod).params : null;
}

/** What an alias without type parameters stands for. */
function through(project: Project, t: B.TSType | null, depth = 0): B.TSType | null {
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return t;
	const alias = depth < 9 && !t.typeParameters ? project.aliasNamed(t.typeName.name) : null;
	return alias ? through(project, alias, depth + 1) : t;
}

/** The type of a function that an interface declares as a method. */
const signatureType = (m: B.TSMethodSignature): B.TSType =>
	({
		type: 'TSFunctionType',
		parameters: m.parameters,
		typeAnnotation: m.typeAnnotation,
		typeParameters: m.typeParameters,
	}) as B.TSFunctionType;

/** What `new Set<Step>([...])` and `new Map<string, Step>([...])` are made of: a list. */
function entriesType(project: Project, e: B.NewExpression, around: Around): B.TSType | null {
	const name = e.callee.type === 'Identifier' ? e.callee.name : '';
	if (name !== 'Map' && name !== 'Set') return null;
	const t = e.typeParameters ? madeType(e) : through(project, given(project, e, around));
	if (typeName(t)?.replace(/^Readonly/, '') !== name) return null;
	const params = (t as B.TSTypeReference).typeParameters?.params ?? [];
	const item =
		name === 'Set' ? params[0] : ({ type: 'TSTupleType', elementTypes: params } as B.TSTupleType);
	return item ? ({ type: 'TSArrayType', elementType: item } as B.TSArrayType) : null;
}

/** The type of an argument of a function in a variable: `next(ctx, () => { ... })`. */
function calledWith(
	project: Project,
	{ callee: c }: B.CallExpression,
	at: number,
	around: Around,
): B.TSType | null {
	const t = c.type === 'Identifier' ? functionType(project, heldType(c, around)) : null;
	return t && argumentType(t.parameters, at);
}

/** What the callback of `xs.map(...)` or `xs.reduce(...)` gives; undefined for another call. */
function collected(
	project: Project,
	e: B.Node,
	around: Around,
	depth: number,
): B.TSType | null | undefined {
	if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return undefined;
	const name = keyName({ key: e.callee.property } as B.Node);
	const isMap = name === 'map';
	if (!isMap && name !== 'reduce' && name !== 'reduceRight') return undefined;
	const said = e.typeParameters;
	if (said?.type === 'TSTypeParameterInstantiation') return present(said.params[0] ?? null);
	const whole = given(project, e, around, depth + 1);
	if (isMap) return present(itemOf(through(project, whole)));
	return whole ?? (e.arguments.length < 2 ? itemOf(heldType(e.callee.object, around)) : null);
}

const lastFunction = (around: Around): number =>
	around.length - 1 - [...around].reverse().findIndex(isFunction);

/** The same through the places that hold it: a literal, an array, a field, an argument. */
function given(project: Project, o: B.Node, around: Around, depth = 0): B.TSType | null {
	const own = said(project, o, around);
	const parent = around.at(-1);
	if (own || !parent || depth > 10) return present(own);
	const outer = around.slice(0, -1);
	switch (parent.type) {
		case 'ConditionalExpression':
			return parent.test === o ? null : given(project, parent, outer, depth + 1);
		case 'LogicalExpression':
		case 'ParenthesizedExpression':
			return given(project, parent, outer, depth + 1);
		case 'ArrowFunctionExpression':
		case 'ReturnStatement': {
			// `xs.map((n) => ({ ... }))` gives a list of them.
			const at = parent.type === 'ReturnStatement' ? lastFunction(outer) : outer.length;
			if (parent.type === 'ArrowFunctionExpression' && parent.body !== o) return null;
			const fn = parent.type === 'ReturnStatement' ? outer[at] : parent;
			const mapped = outer[at - 1];
			const made = mapped && collected(project, mapped, outer.slice(0, at - 1), depth);
			if (made !== undefined) return made;
			// `const log: Layer = (next) => (ctx) => { ... }`
			const t = fn && functionType(project, given(project, fn, outer.slice(0, at), depth + 1));
			return present(annotationOf(t));
		}
		case 'SpreadElement':
			return outer.at(-1)?.type === 'ArrayExpression'
				? given(project, outer.at(-1) as B.Node, outer.slice(0, -1), depth + 1)
				: null;
		case 'ArrayExpression':
			return present(
				itemOf(
					through(project, given(project, parent, outer, depth + 1)),
					parent.elements.indexOf(o as B.Expression),
				),
			);
		case 'ObjectProperty': {
			const holder = outer.at(-1);
			if (holder?.type !== 'ObjectExpression' || parent.computed) return null;
			const t = given(project, holder, outer.slice(0, -1), depth + 1);
			const m = membersOf(project, t).find((x) => keyName(x) === keyName(parent));
			if (m?.type === 'TSMethodSignature') return signatureType(m);
			if (m) return m.type === 'TSPropertySignature' ? present(annotationOf(m)) : null;
			return present(valueOf(through(project, t)));
		}
		case 'ClassProperty':
			return present(annotationOf(parent));
		case 'AssignmentExpression': {
			const { left } = parent;
			if (left.type === 'Identifier') return present(heldType(left, outer));
			if (left.type === 'MemberExpression' && left.computed)
				return present(valueOf(heldType(left.object, outer)));
			if (left.type !== 'MemberExpression' || left.object.type !== 'ThisExpression') return null;
			const cls = around.find((n): n is B.ClassDeclaration => n.type === 'ClassDeclaration');
			const name = keyName({ key: left.property } as B.Node);
			const field = cls && find(cls.body, (n): n is B.ClassProperty => n.type === 'ClassProperty');
			return present(annotationOf(field?.find((f) => keyName(f) === name)));
		}
		case 'CallExpression':
		case 'NewExpression': {
			const at = parent.arguments.indexOf(o as B.Expression);
			if (at < 0) return null;
			const params = parametersOf(project, parent, o);
			const own = params && argumentType(params, at);
			if (own) return present(own);
			if (parent.type === 'NewExpression') return at ? null : entriesType(project, parent, outer);
			const stored = storedType(parent, at, outer);
			// (An object for a function that nobody knows stays a Dictionary, which it can take apart.)
			if (stored || !isFunction(o)) return present(stored);
			return present(calledWith(project, parent, at, outer));
		}
		default:
			return null;
	}
}

/** The type of the place of a literal, however far it is. */
export const typeOfPlace = (project: Project, o: B.Node, around: Around): B.TSType | null =>
	said(project, o, around) ?? given(project, o, around);

/** The type of the place of a literal, when it is near, or when it has methods. */
export function placeType(project: Project, o: B.Node, around: Around): B.TSType | null {
	const own = said(project, o, around);
	if (own) return own;
	const t = given(project, o, around);
	// (What `Partial<T>` takes may lack a method, so it is no object of a class.)
	const isPart = typeName(t) === 'Partial';
	return t && (isPart || methodNames(project, t) || isTable(through(project, t))) ? t : null;
}

/** `Record<string, Handler>` and `{ [name: string]: Handler }`: what is read by a name worked out. */
function isTable(t: B.TSType | null): boolean {
	if (t?.type === 'TSMappedType') return true;
	if (t?.type === 'TSTypeLiteral') return t.members.some((m) => m.type === 'TSIndexSignature');
	return typeName(t) === 'Record';
}
