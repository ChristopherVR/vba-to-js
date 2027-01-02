// The static members of a class that is a value: `kinds[name].parse(text)`, where `kinds` holds classes.
// The object that stands for the class (class-objects.ts) hands the call on: `parse: (text) =>
// Circle.parse(text)`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { ANY, annotationOf, valueType } from './annotations';
import type { HandFile, Project } from './files';
import { isMember, memberName } from './methods';
import { usesThis } from './object-members';
import { call, find, id, isFunction, keyName, member, typed } from './rewrite';
import { Bindings } from './steps/bindings';
import { arrow } from './support-call';

export interface Owner {
	readonly file: HandFile;
	readonly node: B.ClassDeclaration;
}

/** What the object that stands for a class calls making one and testing one. */
export interface StandInNames {
	readonly make: string;
	readonly is: string;
}

const known = new WeakMap<Project, StandInNames>();

/** `make` and `is`, where no class of the program has a static member of that name. */
export function standInNames(project: Project): StandInNames {
	const found = known.get(project);
	if (found) return found;
	const taken = new Set(
		project.files.flatMap(({ program }) =>
			find(program, (n): n is B.ClassMethod => /^Class(?:Method|Property)$/.test(n.type)).flatMap(
				(m) => (m.static ? (keyName(m) ?? []) : []),
			),
		),
	);
	const isTaken = taken.has('make') || taken.has('is');
	const names = isTaken ? { make: 'makeNew', is: 'isMade' } : { make: 'make', is: 'is' };
	known.set(project, names);
	return names;
}

export class ClassStatics {
	/** The members asked of something else than a class by its name, and those that get a value. */
	private readonly asked = new Set<string>();
	private readonly changed = new Set<string>();
	private readonly own: ReadonlySet<string>;

	constructor(
		private readonly project: Project,
		private readonly classes: ReadonlyMap<string, Owner>,
	) {
		const { make, is } = standInNames(project);
		this.own = new Set(['name', make, is]);
		const isClass = (e: B.Node): boolean => e.type === 'Identifier' && classes.has(e.name);
		for (const { program } of project.files) {
			const names = new Bindings(program);
			const isPlain = (e: B.Identifier): boolean => {
				const b = names.of(e);
				const f = b?.node.type === 'VariableDeclarator' ? b.node.init : b?.node;
				return !!f && isFunction(plain(f)) && !b?.uses.some((u) => u.write) && !isClass(e);
			};
			for (const n of find(program, (_): _ is B.Node => true)) {
				if (isMember(n) && !isClass(plain(n.object))) this.asked.add(memberName(n) ?? '');
				// (`make.$inject = ['db'];` of a function changes no class.)
				const to = n.type === 'AssignmentExpression' && isMember(n.left) ? n.left.object : null;
				if (to?.type === 'Identifier' && isPlain(to)) continue;
				if (n.type === 'AssignmentExpression') this.changes(n.left);
				if (n.type === 'UpdateExpression') this.changes(n.argument);
			}
		}
	}

	private changes(to: B.Node): void {
		if (isMember(to)) this.changed.add(memberName(to) ?? '');
	}

	/** What the object of a class has for them. */
	fields(own: Owner): B.ObjectProperty[] {
		const out = new Map<string, B.ObjectProperty>();
		let at: Owner | undefined = own;
		for (let depth = 0; at && depth < 50; depth++) {
			const node: B.ClassDeclaration = at.node;
			for (const m of node.body.body) {
				if ((m.type !== 'ClassMethod' && m.type !== 'ClassProperty') || !m.static) continue;
				if (m.computed || m.key.type !== 'Identifier' || !node.id) continue;
				const key = m.key.name;
				if (out.has(key) || !this.asked.has(key) || this.own.has(key)) continue;
				// (`this` is the class that is asked, and a field that changes is one of the class.)
				if (m.type === 'ClassMethod' ? m.kind !== 'method' : this.changed.has(key)) continue;
				if (at !== own && usesThis(m)) continue;
				out.set(key, this.field(key, node.id.name, m));
			}
			at =
				node.superClass?.type === 'Identifier' ? this.classes.get(node.superClass.name) : undefined;
		}
		return [...out.values()];
	}

	private field(key: string, of: string, m: B.ClassMethod | B.ClassProperty): B.ObjectProperty {
		const from = member(id(of), key);
		if (m.type === 'ClassProperty') return field(key, from);
		const params = named(m.params, (t) => t ?? ANY, this.project);
		return field(key, arrow(params, call(from, newOf(of, params).arguments)));
	}
}

/** Parameters without defaults, for a function that hands them on. */
export function named(
	params: readonly B.Node[],
	open: (t: B.TSType | null) => B.TSType,
	project: Project,
): B.Identifier[] {
	return params.map((given, i): B.Identifier => {
		const p = given.type === 'TSParameterProperty' ? given.parameter : given;
		if (p.type === 'AssignmentPattern') {
			const t = annotationOf(p.left) ?? valueType(p.right, project);
			return optional(nameOf(p.left, i), open(t));
		}
		if (p.type === 'RestElement') {
			const rest = { type: 'RestElement', argument: id(nameOf(p.argument, i)) };
			const t = open(annotationOf(p) ?? annotationOf(p.argument));
			return { ...rest, typeAnnotation: typed(t) } as unknown as B.Identifier;
		}
		const t = typed(open(annotationOf(p)));
		const isOptional = p.type === 'Identifier' && !!p.optional;
		return { ...id(nameOf(p, i)), typeAnnotation: t, optional: isOptional } as B.Identifier;
	});
}

const nameOf = (p: B.Node, at: number): string =>
	p.type === 'Identifier' ? p.name : `part${at + 1}`;

export const optional = (name: string, t: B.TSType): B.Identifier =>
	({ ...id(name), typeAnnotation: typed(t), optional: true }) as B.Identifier;

export const newOf = (name: string, params: readonly B.Node[]): B.NewExpression =>
	({
		type: 'NewExpression',
		callee: id(name),
		arguments: params.map((p) =>
			p.type === 'RestElement'
				? { type: 'SpreadElement', argument: id((p.argument as B.Identifier).name) }
				: id((p as B.Identifier).name),
		),
	}) as unknown as B.NewExpression;

export const field = (key: string, value: B.Expression): B.ObjectProperty =>
	({
		type: 'ObjectProperty',
		key: id(key),
		value,
		computed: false,
		shorthand: false,
	}) as B.ObjectProperty;
