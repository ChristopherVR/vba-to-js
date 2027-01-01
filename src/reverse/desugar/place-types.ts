// What the parts of a program say they are, by their annotations: a parameter, the items of a list,
// a variable or a field, and what a list or a Map is given. Used to find the type of a place
// (object-places.ts).
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import { declared } from './files';
import { isFunction, keyName } from './rewrite';
import { patternNames } from './steps/bindings';

export type Around = readonly B.Node[];

const LISTS = /^(?:Readonly)?Array$/;

export const parameterType = (p: B.Node | undefined): B.TSType | null => {
	const own = p?.type === 'TSParameterProperty' ? p.parameter : p;
	return annotationOf(own?.type === 'AssignmentPattern' ? own.left : own);
};

/** The type of an argument by its place: that of a parameter, or an item of `...rest`. */
export function argumentType(params: readonly B.Node[], at: number): B.TSType | null {
	const last = params.at(-1);
	if (at < 0) return null;
	if (last?.type !== 'RestElement' || at < params.length - 1) return parameterType(params[at]);
	return itemOf(annotationOf(last) ?? annotationOf(last.argument));
}

/** `Clock` of `Clock | undefined`. */
export function present(t: B.TSType | null): B.TSType | null {
	if (t?.type !== 'TSUnionType') return t;
	const all = t.types.filter((x) => !/^TS(?:Undefined|Null)Keyword$/.test(x.type));
	return all.length === 1 ? (all[0] as B.TSType) : t;
}

export function itemOf(t: B.TSType | null, at = -1): B.TSType | null {
	if (t?.type === 'TSTypeOperator') return itemOf(t.typeAnnotation ?? null, at);
	if (t?.type === 'TSTupleType') {
		const item = t.elementTypes[at];
		if (item?.type === 'TSNamedTupleMember') return item.elementType;
		return item && item.type !== 'TSRestType' ? item : null;
	}
	if (t?.type === 'TSArrayType') return t.elementType;
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	return LISTS.test(t.typeName.name) ? (t.typeParameters?.params[0] ?? null) : null;
}

/** `Map<string, User>` of `new Map<string, User>()`. */
export const madeType = (e: B.Node | null | undefined): B.TSType | null =>
	e?.type === 'NewExpression' && e.callee.type === 'Identifier'
		? ({
				type: 'TSTypeReference',
				typeName: e.callee,
				typeParameters: e.typeParameters,
			} as B.TSTypeReference)
		: null;

/** What a variable of the functions around, or a field of `this`, says it is. */
export function heldType(e: B.Node, around: Around): B.TSType | null {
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
export function valueOf(t: B.TSType | null): B.TSType | null {
	const isRecord =
		t?.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		t.typeName.name === 'Record';
	if (isRecord) return t.typeParameters?.params[1] ?? null;
	const index = t?.type === 'TSTypeLiteral' && t.members.find((m) => m.type === 'TSIndexSignature');
	return index ? annotationOf(index) : itemOf(t);
}

/** The type of what a list or a Map is given: `users.push({ ... })`, `this.byName.set(k, { ... })`. */
export function storedType(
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
