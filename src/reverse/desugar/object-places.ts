// The type that the place of an object literal gives it: `{ now: () => 5 }` is a `Clock` in
// `const c: Clock = ...`, as an argument, in a field and inside another literal whose type says so.
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import { declared, type Project } from './files';
import { membersOf, methodNames } from './object-members';
import { find, isFunction, keyName } from './rewrite';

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
	if (t?.type === 'TSArrayType') return t.elementType;
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	return LISTS.test(t.typeName.name) ? (t.typeParameters?.params[0] ?? null) : null;
}

/** The parameters of what a call runs, when only one thing of the program has that name. */
function parametersOf(
	project: Project,
	e: B.CallExpression | B.NewExpression,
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
	return found.length === 1 ? (found[0] as B.ClassMethod).params : null;
}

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
		case 'ArrayExpression':
			return present(itemOf(given(project, parent, outer, depth + 1)));
		case 'ObjectProperty': {
			const holder = outer.at(-1);
			if (holder?.type !== 'ObjectExpression' || parent.computed) return null;
			const t = given(project, holder, outer.slice(0, -1), depth + 1);
			const m = membersOf(project, t).find((x) => keyName(x) === keyName(parent));
			return m?.type === 'TSPropertySignature' ? present(annotationOf(m)) : null;
		}
		case 'ClassProperty':
			return present(annotationOf(parent));
		case 'AssignmentExpression': {
			const { left } = parent;
			if (left.type !== 'MemberExpression' || left.object.type !== 'ThisExpression') return null;
			const cls = around.find((n): n is B.ClassDeclaration => n.type === 'ClassDeclaration');
			const name = keyName({ key: left.property } as B.Node);
			const field = cls && find(cls.body, (n): n is B.ClassProperty => n.type === 'ClassProperty');
			return present(annotationOf(field?.find((f) => keyName(f) === name)));
		}
		case 'CallExpression':
		case 'NewExpression': {
			const at = parent.arguments.indexOf(o as B.Expression);
			return at < 0 ? null : present(parameterType(parametersOf(project, parent)?.[at]));
		}
		default:
			return null;
	}
}

/** The type of the place of a literal, when it is near, or when it has methods. */
export function placeType(project: Project, o: B.Node, around: Around): B.TSType | null {
	const own = said(project, o, around);
	if (own) return own;
	const t = given(project, o, around);
	return t && methodNames(project, t) ? t : null;
}
