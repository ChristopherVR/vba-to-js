// `{ ...DEFAULTS, ...options }` where `options` is a `Partial` of a type with methods: which of its
// properties are given is known when the program runs. Each property of the copy asks for itself:
// `level: 'level' in options ? options.level : DEFAULTS.level`, and a method calls the one given.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { annotationOf } from './annotations';
import type { Project } from './files';
import { nameOf } from './name-index';
import { asMethod, membersOf, methodNames, usesThis } from './object-members';
import {
	block,
	call,
	copyOf,
	find,
	giveBack,
	id,
	isFunction,
	keyName,
	member,
	type Made,
} from './rewrite';
import { saidOptions } from './said-options';
import type { Binding, Bindings } from './steps/bindings';

type Property = B.ObjectExpression['properties'][number];

export interface Options {
	/** What the type has, of which each may be left out. */
	readonly names: ReadonlySet<string>;
	readonly methods: ReadonlySet<string>;
	/** What is given every time, whatever the object had before. */
	readonly always: ReadonlySet<string>;
	/** The property that takes what is given, or else what `p` says. */
	merged(name: string, p: Property): Property | null;
}

/** `log: DEFAULTS.log`, a function without a `this`: a method that calls it. */
function calling(project: Project, whole: B.TSType, q: B.ObjectProperty): B.ObjectMethod | null {
	const name = keyName(q);
	const said = membersOf(project, whole).find((m) => keyName(m) === name);
	if (q.value.type !== 'MemberExpression' || said?.type !== 'TSMethodSignature') return null;
	const params = said.parameters.map((x) => copyOf(x));
	if (!params.every((x) => x.type === 'Identifier')) return null;
	const passed = params.map((x) => id((x as B.Identifier).name));
	const body = block([giveBack(call(q.value, passed))]);
	return {
		...{ type: 'ObjectMethod', kind: 'method', key: id(name ?? ''), computed: false },
		...{ params, body, async: false, generator: false, returnType: said.typeAnnotation },
	} as unknown as B.ObjectMethod;
}

/**
 * What a parameter has by its type, for `{ ...command, run(a) { ... } }`, which gives the copy
 * another method: the others, which may not say `this`, call those of the object.
 */
export function partsByType(
	project: Project,
	names: Bindings | undefined,
	e: B.Node,
	replaced: ReadonlySet<string>,
): Map<string, () => Property> | null {
	const at = plain(e);
	const b = at.type === 'Identifier' ? names?.of(at) : null;
	if (at.type !== 'Identifier' || !b) return null;
	const t = annotationOf(b.node.type === 'VariableDeclarator' ? b.node.id : b.node);
	const methods = methodNames(project, t);
	if (!t || ![...(methods ?? [])].some((m) => replaced.has(m))) return null;
	if (b.uses.some((u) => u.write) || isStored(project, at.name) || isImplemented(project, t))
		return null;
	const out = new Map<string, () => Property>();
	for (const m of membersOf(project, t)) {
		const name = keyName(m);
		if (name === null) return null;
		const value = member(id(at.name), name);
		const read = {
			...{ type: 'ObjectProperty', key: id(name), value, computed: false, shorthand: false },
		} as unknown as B.ObjectProperty;
		if (!methods?.has(name) || replaced.has(name)) {
			out.set(name, () => read);
			continue;
		}
		const method = calling(project, t, read);
		if (!method || asksForItself(project, name, method)) return null;
		out.set(name, () => method);
	}
	return out;
}

/** Whether a class of the program is one of a type: its objects have more than the type says. */
const isImplemented = (project: Project, t: B.TSType): boolean =>
	project
		.classes()
		.some(({ node }) =>
			(node.implements ?? []).some(
				(i) =>
					i.type === 'TSExpressionWithTypeArguments' &&
					t.type === 'TSTypeReference' &&
					nameOf(i.expression) === nameOf(t.typeName),
			),
		);

/** The options that an expression is, when nothing changes them after the copy. */
export function optionsIn(
	project: Project,
	names: Bindings | undefined,
	e: B.Node,
): Options | null {
	const at = plain(e);
	const b = at.type === 'Identifier' ? names?.of(at) : null;
	if (at.type !== 'Identifier' || b?.kind !== 'parameter') return null;
	const p = b.node.type === 'AssignmentPattern' ? b.node.left : b.node;
	const t = annotationOf(p);
	const of = t?.type === 'TSTypeReference' && nameOf(t.typeName as B.Node) === 'Partial';
	const open = (of ? t.typeParameters?.params[0] : t) as B.TSType | null | undefined;
	const members = membersOf(project, open ?? null);
	const isPart = of || members.every((m) => m.type === 'TSPropertySignature' && !!m.optional);
	const whole = isPart && members.length ? (open ?? null) : null;
	const methods = methodNames(project, whole) ?? new Set<string>();
	if (!whole || b.uses.some((u) => u.write) || isStored(project, at.name)) return null;
	const own = new Set(membersOf(project, whole).map((m) => keyName(m) ?? ''));
	return optionsOf(project, at, p, b, { names: own, methods, whole });
}

/** What plain JavaScript gives a parameter, as its calls say (said-options.ts). */
export function optionsSaid(
	project: Project,
	names: Bindings | undefined,
	program: B.Program,
	e: B.Node,
	isMethod: (name: string) => boolean,
): Options | null {
	const at = plain(e);
	const b = at.type === 'Identifier' ? names?.of(at) : null;
	if (at.type !== 'Identifier' || b?.kind !== 'parameter') return null;
	const p = b.node.type === 'AssignmentPattern' ? b.node.left : b.node;
	if (annotationOf(p) || b.uses.some((u) => u.write) || isStored(project, at.name)) return null;
	const said = saidOptions(project, program, b);
	if (!said) return null;
	const own = [...said.names.keys()];
	const methods = new Set(own.filter(isMethod));
	// A method is replaced by a function, and not by anything else.
	if ([...methods].some((name) => !said.functions.has(name))) return null;
	const always = new Set(own.filter((name) => said.names.get(name)));
	return optionsOf(project, at, p, b, { names: new Set(own), methods, whole: null, always });
}

function optionsOf(
	project: Project,
	at: B.Identifier,
	p: B.Node,
	b: Binding,
	said: {
		readonly names: ReadonlySet<string>;
		readonly methods: ReadonlySet<string>;
		readonly whole: B.TSType | null;
		readonly always?: ReadonlySet<string>;
	},
): Options | null {
	const { names, methods, whole } = said;
	const isOpen = p.type === 'Identifier' && !!p.optional;
	if (isOpen && (b.uses.length > 1 || !filled(project, p))) return null;
	const has = (name: string): B.Expression => {
		const key = { type: 'StringLiteral', value: name } as B.StringLiteral;
		return {
			type: 'BinaryExpression',
			operator: 'in',
			left: key,
			right: id(at.name),
		} as B.Expression;
	};
	return {
		names,
		methods,
		always: said.always ?? new Set(),
		merged(name, given) {
			if (given.type === 'SpreadElement') return null;
			if (methods.has(name)) {
				const own =
					given.type === 'ObjectMethod'
						? given
						: (asMethod(given) ?? (whole && calling(project, whole, given)));
				const params = own?.params ?? [];
				const isPlain = (x: B.Node): x is B.Identifier => x.type === 'Identifier';
				if (!own || own.kind !== 'method' || own.generator || !params.every(isPlain)) return null;
				if (asksForItself(project, name, own)) return null;
				// (`this` of the method is the copy, and the options are a name of their own.)
				if (find(own, (n): n is B.Identifier => isPlain(n) && n.name === at.name).length)
					return null;
				const theirs = call(
					member(id(at.name), name),
					params.map((x) => id((x as B.Identifier).name)),
				);
				const method = copyOf(own);
				method.body = block([
					{
						type: 'IfStatement',
						test: has(name),
						consequent: block([giveBack(theirs)]),
						alternate: null,
					} as unknown as B.Statement,
					...method.body.body,
				]);
				return method;
			}
			if (given.type !== 'ObjectProperty') return null;
			return {
				...{ type: 'ObjectProperty', key: id(name), computed: false, shorthand: false },
				value: {
					type: 'ConditionalExpression',
					test: has(name),
					consequent: member(id(at.name), name),
					alternate: given.value,
				},
			} as unknown as Property;
		},
	};
}

/** Writes `options?: Partial<T>`, which nothing else asks for, as `options: Partial<T> = {}`. */
function filled(project: Project, p: B.Identifier): boolean {
	for (const { program } of project.files)
		for (const f of find(program, isFunction)) {
			const params = f.params as B.Node[];
			const at = params.indexOf(p);
			if (at < 0) continue;
			const right = { type: 'ObjectExpression', properties: [] } as unknown as B.Expression;
			params[at] = { type: 'AssignmentPattern', left: p, right } as B.AssignmentPattern;
			p.optional = false;
			return true;
		}
	return false;
}

/** Whether the program stores into a property of something of that name. */
const isStored = (project: Project, name: string): boolean =>
	project.files.some(
		({ program }) =>
			find(program, (n): n is B.AssignmentExpression => {
				if (n.type !== 'AssignmentExpression' || n.left.type !== 'MemberExpression') return false;
				return nameOf(n.left.object) === name;
			}).length,
	);

/** Whether one is the other, or a copy of it. */
function isSame(a: B.Node, b: B.Node): boolean {
	const [x, y] = [a, b].map((n) => (n.loc ?? (n as Made).from)?.start);
	return !!x && x.line === y?.line && x.column === y.column;
}

/** Whether another object of the program has a function of that name that says `this`. */
const asksForItself = (project: Project, name: string, own: B.ObjectMethod): boolean =>
	project.files.some(
		({ program }) =>
			find(program, (n): n is B.ObjectMethod | B.ObjectProperty => {
				if (n.type !== 'ObjectMethod' && n.type !== 'ObjectProperty') return false;
				if (isSame(n, own) || keyName(n) !== name) return false;
				return usesThis(n) && (n.type === 'ObjectMethod' || isFunction(n.value));
			}).length,
	);
