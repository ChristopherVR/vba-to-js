// `const add = (l: number[]) => l.push(1)`: an arrow whose body is such a call mostly runs for what it
// does, and is written as a Sub. Where its value is used, it says so: with the type the variable or
// the parameter that it goes to has, or the one the method gives.
import type * as B from '@babel/types';
import { isStatementLike, visitAll } from '../function-shape';
import { changes, isArrayType } from '../value-functions';
import type { Project } from './files';

const RESULTS: Readonly<Record<string, B.TSType['type']>> = {
	push: 'TSNumberKeyword',
	unshift: 'TSNumberKeyword',
	delete: 'TSBooleanKeyword',
	set: 'TSAnyKeyword',
	add: 'TSAnyKeyword',
};

const isQuiet = (n: B.Node | null | undefined): n is B.ArrowFunctionExpression =>
	n?.type === 'ArrowFunctionExpression' &&
	!n.returnType &&
	n.body.type === 'CallExpression' &&
	isStatementLike(n.body);

/** The function type a variable or a parameter has. */
function functionType(n: B.Node | null | undefined, project: Project): B.TSFunctionType | null {
	const type =
		n?.type === 'Identifier' && n.typeAnnotation?.type === 'TSTypeAnnotation'
			? n.typeAnnotation.typeAnnotation
			: null;
	const own =
		type?.type === 'TSTypeReference' && type.typeName.type === 'Identifier'
			? project.aliasNamed(type.typeName.name)
			: type;
	return own?.type === 'TSFunctionType' ? own : null;
}

const says = (fn: B.ArrowFunctionExpression, type: B.TSType): void => {
	fn.returnType = { type: 'TSTypeAnnotation', typeAnnotation: type } as B.TSTypeAnnotation;
};

/** Gives a function what its place says of it: its result, and the arrays that it changes. */
function informed(fn: B.Node | null | undefined, type: B.TSFunctionType | null): void {
	if (!type || fn?.type !== 'ArrowFunctionExpression') return;
	const result = type.typeAnnotation?.typeAnnotation;
	if (isQuiet(fn) && result && result.type !== 'TSVoidKeyword') says(fn, result);
	fn.params.forEach((p, i) => {
		const given = type.parameters[i];
		if (p.type !== 'Identifier' || p.typeAnnotation || given?.type !== 'Identifier') return;
		const { typeAnnotation } = given;
		if (typeAnnotation?.type !== 'TSTypeAnnotation') return;
		if (isArrayType(typeAnnotation.typeAnnotation) && changes(fn, p.name))
			p.typeAnnotation = typeAnnotation;
	});
}

export function arrowResults(project: Project): void {
	for (const { program } of project.files) {
		/** Names called for their value. */
		const used = new Set<string>();
		const dropped = new Set<B.Node>();
		visitAll(program, (n) => {
			if (n.type === 'ExpressionStatement') dropped.add(n.expression);
		});
		visitAll(program, (n) => {
			if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && !dropped.has(n))
				used.add(n.callee.name);
		});
		visitAll(program, (n) => {
			if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
				informed(n.init, functionType(n.id, project));
				if (!isQuiet(n.init) || !used.has(n.id.name)) return;
				const { callee } = n.init.body as B.CallExpression;
				if (callee.type !== 'MemberExpression') return;
				const name = callee.property.type === 'Identifier' ? callee.property.name : '';
				const result = Object.hasOwn(RESULTS, name) ? RESULTS[name] : undefined;
				if (result) says(n.init, { type: result } as B.TSType);
			} else if (n.type === 'CallExpression' && n.callee.type === 'Identifier') {
				if (!n.arguments.some((a) => a.type === 'ArrowFunctionExpression')) return;
				const fn = project.functionNamed(n.callee.name);
				n.arguments.forEach((a, i) => informed(a, functionType(fn?.params[i], project)));
			}
		});
	}
}
