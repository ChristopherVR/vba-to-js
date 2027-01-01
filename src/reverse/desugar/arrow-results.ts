// `const add = (l: number[]) => l.push(1)`: an arrow whose body is such a call mostly runs for what it
// does, and is written as a Sub. Where its value is used, it says so: with the type the variable or
// the parameter that it goes to has, or the one the method gives. A function that is given back or
// held in an object (`() => handlers.delete(run)`) says so too, unless its place says it gives nothing.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isStatementLike, visitAll } from '../function-shape';
import { changes, isArrayType } from '../value-functions';
import type { Project } from './files';
import { membersOf } from './library-methods';
import { NameIndex } from './name-index';
import { Receivers } from './receivers';
import { find, isFunction } from './rewrite';
import { keyword } from './support-call';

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
	return type && typeNamed(type, project);
}

function typeNamed(type: B.TSType, project: Project): B.TSFunctionType | null {
	const own =
		type.type === 'TSTypeReference' && type.typeName.type === 'Identifier'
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

/** What tells whether an object of the program has the method itself, by project. */
const owners = new WeakMap<Project, { names: Set<string>; receivers: Receivers | null }>();

/** Whether a method may be one of an object of the program: it gives what that one gives. */
function isMaybeOwn(project: Project, { object }: B.MemberExpression, name: string): boolean {
	const known = owners.get(project) ?? { names: membersOf(project), receivers: null };
	owners.set(project, known);
	if (!known.names.has(name)) return false;
	known.receivers ??= new Receivers(project, true);
	return known.receivers.of(plain(object)) !== 'other';
}

/** The type that the method an arrow calls gives. */
function ownResult(fn: B.ArrowFunctionExpression, project: Project): B.TSType | null {
	const { callee } = fn.body as B.CallExpression;
	if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return null;
	const { name } = callee.property;
	const type = Object.hasOwn(RESULTS, name) ? RESULTS[name] : undefined;
	if (type && isMaybeOwn(project, callee, name)) return keyword('Any');
	return type ? ({ type } as B.TSType) : null;
}

/** The arrows that a function gives back, and the type it says they have. */
function returned(n: B.Node): [B.Node, B.TSType | null][] {
	if (!isFunction(n)) return [];
	const said = n.returnType?.type === 'TSTypeAnnotation' ? n.returnType.typeAnnotation : null;
	if (n.body.type !== 'BlockStatement') return [[n.body, said]];
	return find(
		n.body,
		(r): r is B.ReturnStatement => r.type === 'ReturnStatement' && !!r.argument,
		(x) => !isFunction(x),
	).map((r) => [r.argument as B.Node, said]);
}

/** Gives an arrow that is kept the result it has, unless what keeps it says it has none. */
function keptResult(fn: B.Node, type: B.TSType | null, project: Project): void {
	if (!isQuiet(fn)) return;
	const own = type && typeNamed(type, project);
	if (own) return informed(fn, own);
	const result = ownResult(fn, project);
	if (result) says(fn, result);
}

/** Gives the arrows that a call hands over the results that the function it calls asks for. */
function handedResults(
	n: B.CallExpression,
	isDropped: boolean,
	project: Project,
	index: () => NameIndex,
): void {
	if (!n.arguments.some((a) => a.type === 'ArrowFunctionExpression')) return;
	const { callee } = n;
	const named = callee.type === 'Identifier' ? project.functionNamed(callee.name) : undefined;
	const quiet = n.arguments.some(isQuiet);
	const fn = named ?? (quiet ? index().target(n) : null);
	if (fn)
		n.arguments.forEach((a, i) => {
			const p = fn.params[i];
			const type = functionType(p, project);
			if (type) informed(a, type);
			else if (p?.type === 'Identifier' && !p.typeAnnotation) keptResult(a, null, project);
		});
	// `p.then((x) => xs.push(x))` is a promise of the number.
	else if (!isDropped && callee.type === 'Identifier' && callee.name === ' support PromiseThen')
		for (const a of n.arguments) keptResult(a, null, project);
}

export function arrowResults(project: Project): void {
	let names: NameIndex | null = null;
	const index = (): NameIndex => (names ??= new NameIndex(project));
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
			for (const [fn, type] of returned(n)) keptResult(fn, type, project);
			if (n.type === 'ObjectProperty') keptResult(n.value, null, project);
			if (n.type === 'ArrayExpression')
				for (const item of n.elements) if (item) keptResult(item, null, project);
			if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
				informed(n.init, functionType(n.id, project));
				if (!isQuiet(n.init) || !used.has(n.id.name)) return;
				const result = ownResult(n.init, project);
				if (result) says(n.init, result);
			} else if (n.type === 'CallExpression') handedResults(n, dropped.has(n), project, index);
		});
	}
}
