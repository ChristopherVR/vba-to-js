// The type that the place of an object literal gives it: `{ now: () => 5 }` is a `Clock` in
// `const c: Clock = ...`, as an argument, in a field and inside another literal whose type says so.
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import { declared, type Project } from './files';
import { membersOf, methodNames } from './object-members';
import { find, isFunction, keyName } from './rewrite';
import { patternNames } from './steps/bindings';

type Around = readonly B.Node[];

const LISTS = /^(?:Readonly)?Array$/;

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
		const p = project.functionNamed(parent.callee.name)?.params[
			parent.arguments.indexOf(o as B.Expression)
		];
		return p?.type === 'Identifier' ? annotationOf(p) : null;
	}
	return null;
}

const parameterType = (p: B.Node | undefined): B.TSType | null => {
	const own = p?.type === 'TSParameterProperty' ? p.parameter : p;
	return annotationOf(own?.type === 'AssignmentPattern' ? own.left : own);
};

/** `Clock` of `Clock | undefined`. */
function present(t: B.TSType | null): B.TSType | null {
	if (t?.type !== 'TSUnionType') return t;
	const all = t.types.filter((x) => !/^TS(?:Undefined|Null)Keyword$/.test(x.type));
	return all.length === 1 ? (all[0] as B.TSType) : t;
}

function itemOf(t: B.TSType | null): B.TSType | null {
	if (t?.type === 'TSTypeOperator') return itemOf(t.typeAnnotation ?? null);
	if (t?.type === 'TSArrayType') return t.elementType;
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	return LISTS.test(t.typeName.name) ? (t.typeParameters?.params[0] ?? null) : null;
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

/** `Map<string, User>` of `new Map<string, User>()`. */
const madeType = (e: B.Node | null | undefined): B.TSType | null =>
	e?.type === 'NewExpression' && e.callee.type === 'Identifier'
		? ({
				type: 'TSTypeReference',
				typeName: e.callee,
				typeParameters: e.typeParameters,
			} as B.TSTypeReference)
		: null;

/** What a variable of the functions around, or a field of `this`, says it is. */
function heldType(e: B.Node, around: Around): B.TSType | null {
	if (e.type === 'MemberExpression' && e.object.type === 'ThisExpression') {
		const cls = around.find((n): n is B.ClassDeclaration => n.type === 'ClassDeclaration');
		const name = keyName({ key: e.property } as B.Node);
		const fields = (cls?.body.body ?? []).flatMap((m): B.Node[] => {
			if (m.type === 'ClassProperty') return keyName(m) === name ? [m] : [];
			if (m.type !== 'ClassMethod' || m.kind !== 'constructor') return [];
			return m.params.filter(
				(p) => p.type === 'TSParameterProperty' && patternNames(p).some((i) => i.name === name),
			);
		});
		const [field] = fields;
		return field?.type === 'ClassProperty'
			? (annotationOf(field) ?? madeType(field.value))
			: parameterType(field);
	}
	if (e.type !== 'Identifier') return null;
	const isNamed = (p: B.Node): boolean => patternNames(p).some((i) => i.name === e.name);
	for (const n of [...around].reverse()) {
		const param = isFunction(n) ? n.params.find(isNamed) : undefined;
		if (param) return parameterType(param);
		const body =
			n.type === 'BlockStatement' || n.type === 'Program' ? (n.body as B.Statement[]) : [];
		for (const s of body) {
			const d = declared(s);
			const v = d.type === 'VariableDeclaration' && d.declarations.find((x) => isNamed(x.id));
			if (v) return annotationOf(v.id) ?? madeType(v.init);
		}
	}
	return null;
}

/** The type of what `held[key]` is. */
function valueOf(t: B.TSType | null): B.TSType | null {
	const isRecord =
		t?.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		t.typeName.name === 'Record';
	if (isRecord) return t.typeParameters?.params[1] ?? null;
	const index = t?.type === 'TSTypeLiteral' && t.members.find((m) => m.type === 'TSIndexSignature');
	return index ? annotationOf(index) : itemOf(t);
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

/** The type of what a list or a Map is given: `users.push({ ... })`, `this.byName.set(k, { ... })`. */
function storedType(
	{ callee: c }: B.CallExpression | B.NewExpression,
	at: number,
	around: Around,
): B.TSType | null {
	if (c.type !== 'MemberExpression' || c.computed) return null;
	const name = keyName({ key: c.property } as B.Node);
	const t = heldType(c.object, around);
	if (name === 'push' || name === 'unshift') return itemOf(t);
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	const [first, second] = t.typeParameters?.params ?? [];
	if (name === 'set' && at === 1 && t.typeName.name === 'Map') return second ?? null;
	return name === 'add' && t.typeName.name === 'Set' ? (first ?? null) : null;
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
			const mapped = outer[at - 1];
			if (parent.type === 'ArrowFunctionExpression' && parent.body !== o) return null;
			if (mapped?.type !== 'CallExpression' || mapped.callee.type !== 'MemberExpression')
				return null;
			if (keyName({ key: mapped.callee.property } as B.Node) !== 'map') return null;
			return present(itemOf(given(project, mapped, outer.slice(0, at - 1), depth + 1)));
		}
		case 'SpreadElement':
			return outer.at(-1)?.type === 'ArrayExpression'
				? given(project, outer.at(-1) as B.Node, outer.slice(0, -1), depth + 1)
				: null;
		case 'ArrayExpression':
			return present(itemOf(given(project, parent, outer, depth + 1)));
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
			const own = parameterType(parametersOf(project, parent, o)?.[at]);
			return present(own ?? storedType(parent, at, outer));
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
	return t && methodNames(project, t) ? t : null;
}
