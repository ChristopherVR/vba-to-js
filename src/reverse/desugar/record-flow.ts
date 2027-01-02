// Which record types (`interface HasId { id: number }`) the program gives objects of a class:
// `label(user)` of `label(x: HasId)`. TypeScript asks only that the object has the members.
import type * as B from '@babel/types';
import { callSignature, isActing } from '../acting-types';
import { plain } from '../array-changes';
import { annotationOf } from './annotations';
import type { Project } from './files';
import { membersOf, Receivers, type Holder } from './receivers';
import { find, id, isFunction, keyName } from './rewrite';

/** Types that hold what their arguments say. */
const HOLDS =
	/^(?:Readonly)?(?:Array|Map|Set)$|^(?:Promise|Awaited|Readonly|Required|Partial|NonNullable|Record|Iterable|Iterator|IterableIterator|Generator)$/;
/** Methods that give the list, or what is in it. */
const GIVES =
	/^(?:filter|slice|concat|sort|reverse|toSorted|toReversed|splice|find|findLast|at|pop|shift|get|values|flat)$/;
const TAKES = /^(?:push|unshift|add|set|fill|splice|concat)$/;
/** Methods that hand each item to a function. */
const WALKS = /^(?:map|filter|forEach|some|every|find|findIndex|findLast|flatMap)$/;
const STARTS = /^(?:Map|Set|Array|Promise)$/;
const DEEP = 10;

type Call = B.CallExpression | B.OptionalCallExpression | B.NewExpression;
type Access = B.MemberExpression | B.OptionalMemberExpression;
/** What a value may be: an object with a class, or one of a record type, by its key. */
type Source = Holder | string;

const isAccess = (n: B.Node): n is Access =>
	n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression';

const nameIn = (t: B.Node): string | null =>
	t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' ? t.typeName.name : null;

const argumentsOf = (n: B.Node): readonly B.TSType[] =>
	((n as B.TSTypeReference).typeParameters?.params ?? []) as readonly B.TSType[];

/** What `new Error(...)` has. */
const ERROR = {
	type: 'ClassDeclaration',
	id: id('Error'),
	body: {
		type: 'ClassBody',
		body: ['message', 'name', 'stack'].map((key) => ({ type: 'ClassProperty', key: id(key) })),
	},
} as unknown as B.ClassDeclaration;

const isErrorName = (name: string | null): boolean => /^[A-Z]?[a-zA-Z]*Error$/.test(name ?? '');

/** An object of which VBA makes a class of its own. */
const hasMethods = (o: B.ObjectExpression): boolean =>
	o.properties.some((p) => p.type === 'ObjectMethod');

const isPrivate = (m: B.Node): boolean =>
	m.type === 'ClassPrivateProperty' ||
	m.type === 'ClassPrivateMethod' ||
	/^pr/.test((m as B.ClassProperty).accessibility ?? '');

const isOptional = (m: B.Node): boolean => !!(m as B.TSPropertySignature).optional;

/** The values that a function gives back. */
export function resultsOf(f: B.Node): B.Node[] {
	const body = (f as B.ArrowFunctionExpression).body as B.Node | undefined;
	if (!body) return [];
	if (body.type !== 'BlockStatement') return [body];
	return find(
		body,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
		(n) => !isFunction(n),
	).flatMap((r) => (r.argument ? [r.argument] : []));
}

export class RecordFlow {
	private readonly receivers: Receivers;
	private readonly named = new Map<string, readonly B.Node[] | null>();
	/** What a type parameter extends, by each place that names it; null for nothing. */
	private readonly constraints = new Map<B.Node, B.TSType | null>();
	private readonly parameters = new Map<string, readonly B.TSTypeParameter[]>();
	private readonly reached = new Map<string, Set<Holder>>();
	private readonly types = new Map<string, readonly B.Node[]>();
	/** Those that a literal with a getter is written for, which are classes (accessor-objects.ts). */
	private readonly acting = new Set<string>();
	private changed = false;

	constructor(private readonly project: Project) {
		this.receivers = new Receivers(project, true);
		for (const { program } of project.files)
			for (const n of find(program, (_): _ is B.Node => true)) {
				const own = (n as B.Function).typeParameters;
				if (own?.type !== 'TSTypeParameterDeclaration') continue;
				const name = (n as B.ClassDeclaration).id?.name;
				if (name) this.parameters.set(name, own.params);
				for (const p of own.params)
					for (const t of find(n, (x): x is B.TSTypeReference => nameIn(x) === String(p.name)))
						this.constraints.set(t, p.constraint ?? null);
			}
	}

	/** The record types, by their keys, that objects of a class are given to. */
	find(): ReadonlySet<string> {
		const sites: (() => void)[] = [];
		for (const { program } of this.project.files)
			for (const n of find(program, (_): _ is B.Node => true)) this.site(n, sites);
		do {
			this.changed = false;
			for (const s of sites) s();
		} while (this.changed);
		const keys = new Set(
			[...this.reached].flatMap(([key, all]) => (all.size && !this.acting.has(key) ? [key] : [])),
		);
		// (`T extends { length: number }` is for texts and arrays.)
		for (const [key, members] of this.types)
			if (members.length === 1 && keyName(members[0] as B.Node) === 'length') keys.add(key);
		return keys;
	}

	/** The key of a record type that is written out, or that a name stands for. */
	keyOf(t: B.Node): string | null {
		const name = nameIn(t);
		if (name === null)
			return t.type === 'TSTypeLiteral' && isRecord(t) ? this.keep(shapeOf(t), t.members) : null;
		if (this.constraints.has(t)) return null;
		let members = this.named.get(name);
		if (members === undefined) this.named.set(name, (members = this.membersNamed(name)));
		return members && this.keep(name, members);
	}

	private keep(key: string, members: readonly B.Node[]): string {
		this.types.set(key, members);
		return key;
	}

	private membersNamed(name: string): readonly B.Node[] | null {
		const h = this.receivers.classNamed(name);
		if (!h) {
			const t = this.project.aliasNamed(name);
			return t?.type === 'TSTypeLiteral' && isRecord(t) ? t.members : null;
		}
		const all: B.Node[] = [];
		const add = (i: Holder, depth: number): boolean => {
			if (i.type !== 'TSInterfaceDeclaration' || depth > DEEP) return false;
			if (!isRecord(i.body) && (i.body.body.length || !i.extends?.length)) return false;
			if (this.receivers.bases(i).length !== (i.extends?.length ?? 0)) return false;
			all.push(...i.body.body);
			return this.receivers.bases(i).every((b) => add(b, depth + 1));
		};
		return add(h, 0) ? all : null;
	}

	/** The record types and the classes in a type. */
	private parts(t: B.Node | null | undefined, depth = 0): Source[] {
		if (!t || depth > DEEP) return [];
		const of = (...all: (B.Node | null | undefined)[]): Source[] =>
			all.flatMap((x) => this.parts(x, depth + 1));
		const key = this.keyOf(t);
		if (key !== null) return [key];
		switch (t.type) {
			case 'TSTypeReference': {
				const name = nameIn(t);
				if (name === null) return [];
				if (this.constraints.has(t)) return of(this.constraints.get(t));
				const h = this.receivers.classNamed(name);
				if (h) return [h];
				if (isErrorName(name)) return [ERROR];
				if (HOLDS.test(name)) return of(...argumentsOf(t));
				return of(this.project.aliasNamed(name));
			}
			case 'TSArrayType':
				return of(t.elementType);
			case 'TSUnionType':
				return of(...t.types);
			case 'TSTupleType':
				return of(...t.elementTypes);
			case 'TSNamedTupleMember':
				return of(t.elementType);
			case 'TSParenthesizedType':
			case 'TSTypeOperator':
			case 'TSRestType':
			case 'TSOptionalType':
				return t.type === 'TSTypeOperator' && t.operator !== 'readonly' ? [] : of(t.typeAnnotation);
			default:
				return [];
		}
	}

	private functionOf(e: B.Node): B.Node | null {
		const at = plain(e);
		if (isFunction(at)) return at;
		if (at.type === 'Identifier') {
			const fn = this.project.functionNamed(at.name);
			if (fn) return fn;
			const { type, init } = this.receivers.declaredAs(at);
			return type ?? (init && isFunction(init) ? init : null);
		}
		return isAccess(at) ? this.memberOf(at) : null;
	}

	private memberOf(e: Access): B.Node | null {
		const h = e.computed ? null : this.receivers.of(e.object);
		const name = keyName({ key: e.property } as B.Node);
		const m = h && h !== 'other' && name ? this.receivers.declaring(h, name)?.m : null;
		if (!m || m.type === 'ClassMethod' || m.type === 'TSMethodSignature') return m ?? null;
		const value = (m as B.ClassProperty).value;
		return annotationOf(m) ?? (value && isFunction(value) ? value : null);
	}

	private constructorOf(callee: B.Node): B.Node | null {
		let h =
			callee.type === 'Identifier'
				? this.receivers.classNamed(callee.name)
				: callee.type === 'Super'
					? this.receivers.of(callee)
					: null;
		for (let i = 0; h && h !== 'other' && i < DEEP; i++, h = this.receivers.bases(h)[0] ?? null) {
			const own = membersOf(h).find((m) => m.type === 'ClassMethod' && m.kind === 'constructor');
			if (own) return own;
		}
		return null;
	}

	/** What an expression may be. */
	private sources(e: B.Node | null | undefined, depth = 0): Source[] {
		if (!e || depth > DEEP) return [];
		const at = plain(e);
		const of = (...all: (B.Node | null | undefined)[]): Source[] =>
			all.flatMap((x) => this.sources(x, depth + 1));
		const held = this.receivers.of(at);
		const known = held && held !== 'other' ? [held] : [];
		switch (at.type) {
			case 'ConditionalExpression':
				return of(at.consequent, at.alternate);
			case 'LogicalExpression':
				return of(at.left, at.right);
			case 'AssignmentExpression':
				return of(at.right);
			case 'AwaitExpression':
				return of(at.argument);
			case 'ArrayExpression':
				return of(...at.elements.map((x) => (x?.type === 'SpreadElement' ? x.argument : x)));
			case 'ObjectExpression':
				return hasMethods(at) ? [at] : [];
			case 'NewExpression': {
				const name = at.callee.type === 'Identifier' ? at.callee.name : '';
				if (!known.length && isErrorName(name)) return [ERROR];
				return STARTS.test(name) && !known.length ? of(...at.arguments) : known;
			}
			case 'Identifier': {
				const { type, init } = this.receivers.declaredAs(at);
				return [...known, ...(type ? this.parts(type) : of(init))];
			}
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				if (at.computed) return [...known, ...of(at.object)];
				return [...known, ...this.parts(this.memberOf(at))];
			case 'CallExpression':
			case 'OptionalCallExpression': {
				const f = this.functionOf(at.callee);
				const given = f && ((f as B.Function).returnType ?? (f as B.TSFunctionType).typeAnnotation);
				if (given)
					return [...known, ...this.parts(annotationOf({ typeAnnotation: given } as never))];
				if (f) return [...known, ...of(...resultsOf(f))];
				if (!isAccess(at.callee) || at.callee.computed) return known;
				const name = keyName({ key: at.callee.property } as B.Node) ?? '';
				const on = at.callee.object;
				if (on.type === 'Identifier' && /^(?:Array|Object)$/.test(on.name))
					return of(at.arguments[0]);
				const made = name === 'map' ? at.arguments[0] : null;
				const by = made && this.functionOf(made);
				if (by) return of(...resultsOf(by));
				return [...known, ...(GIVES.test(name) ? of(on) : [])];
			}
			default:
				return known;
		}
	}

	private declaring(h: Holder, name: string, depth = 0): B.Node | null {
		const own = this.receivers.declaring(h, name)?.m;
		if (own || depth > DEEP || !('superClass' in h) || h.superClass?.type !== 'Identifier')
			return own ?? null;
		const above = this.receivers.classNamed(h.superClass.name);
		if (!above && !isErrorName(h.superClass.name)) return null;
		return this.declaring(above ?? ERROR, name, depth + 1);
	}

	private fits(h: Holder, key: string): boolean {
		let some = false;
		for (const m of this.types.get(key) ?? []) {
			const name = keyName(m) ?? '';
			const own = this.declaring(h, name);
			if (own ? isPrivate(own) : !isOptional(m)) return false;
			some ||= !!own;
		}
		return some;
	}

	private reach(key: string, from: Source): void {
		const all = this.reached.get(key) ?? new Set();
		this.reached.set(key, all);
		for (const h of typeof from === 'string' ? [...(this.reached.get(from) ?? [])] : [from]) {
			const isMade =
				h.type === 'ObjectExpression'
					? hasMethods(h)
					: h.type === 'TSInterfaceDeclaration'
						? isActing(h.body)
						: h.type !== 'TSTypeLiteral';
			if (!isMade || all.has(h) || !this.fits(h, key)) continue;
			all.add(h);
			this.changed = true;
		}
	}

	private join(t: B.Node | null | undefined, from: () => Source[]): void {
		const keys = this.parts(t).filter((p) => typeof p === 'string');
		if (!keys.length) return;
		for (const s of from()) for (const key of keys) this.reach(key, s);
	}

	/** Puts the value `e` in a place of the type `t`. */
	private give(t: B.Node | null | undefined, e: B.Node | null | undefined, depth = 0): void {
		if (!t || !e || depth > DEEP) return;
		const at = plain(e);
		if (at.type === 'ObjectExpression') {
			for (const key of this.parts(t))
				for (const m of typeof key === 'string' ? (this.types.get(key) ?? []) : []) {
					const name = keyName(m);
					const own = at.properties.find((p) => p.type === 'ObjectProperty' && keyName(p) === name);
					if (own) this.give(annotationOf(m), (own as B.ObjectProperty).value, depth + 1);
				}
			if (!hasMethods(at)) return;
			if (at.properties.some((p) => p.type === 'ObjectMethod' && p.kind !== 'method')) {
				for (const key of this.parts(t)) if (typeof key === 'string') this.acting.add(key);
				return;
			}
		}
		if (at.type === 'ArrayExpression') {
			for (const x of at.elements)
				this.give(t, x?.type === 'SpreadElement' ? x.argument : x, depth + 1);
			return;
		}
		this.join(t, () => this.sources(at));
	}

	private site(n: B.Node, sites: (() => void)[]): void {
		const give = (t: B.Node | null | undefined, e: B.Node | null | undefined): void => {
			if (t && e) sites.push(() => this.give(t, e));
		};
		if (isFunction(n) && n.returnType)
			for (const r of resultsOf(n))
				give(annotationOf({ typeAnnotation: n.returnType } as never), r);
		switch (n.type) {
			case 'VariableDeclarator':
				return give(annotationOf(n.id), n.init);
			case 'AssignmentPattern':
				return give(annotationOf(n.left), n.right);
			case 'ClassProperty':
				return give(annotationOf(n), n.value);
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
				return give(n.typeAnnotation, n.expression);
			case 'AssignmentExpression':
				return give(this.receivers.declaredAs(n.left).type, n.right);
			case 'TSTypeReference':
				this.applied(nameIn(n), argumentsOf(n), sites);
				return;
			case 'CallExpression':
			case 'OptionalCallExpression':
			case 'NewExpression':
				this.call(n, give, sites);
		}
	}

	/** `Repo<User>` of `class Repo<T extends HasId>`. */
	private applied(name: string | null, given: readonly B.TSType[], sites: (() => void)[]): void {
		const own = name === null ? undefined : this.parameters.get(name);
		for (const [i, p] of (own ?? []).entries())
			if (p.constraint && given[i])
				sites.push(() => this.join(p.constraint, () => this.parts(given[i])));
	}

	private call(
		n: Call,
		give: (t: B.Node | null | undefined, e: B.Node | null | undefined) => void,
		sites: (() => void)[],
	): void {
		const isMade = n.type === 'NewExpression' || n.callee.type === 'Super';
		const f = isMade ? this.constructorOf(n.callee) : this.functionOf(n.callee);
		if (n.callee.type === 'Identifier') this.applied(n.callee.name, argumentsOf(n), sites);
		if (f) {
			const all = ((f as B.Function).params ??
				(f as B.TSFunctionType).parameters ??
				[]) as B.Node[];
			n.arguments.forEach((a, i) => {
				const p = all[i] ?? all.at(-1);
				const at = p?.type === 'TSParameterProperty' ? p.parameter : p;
				if (at && (all[i] || at.type === 'RestElement'))
					give(annotationOf(at.type === 'AssignmentPattern' ? at.left : at), a);
			});
			return;
		}
		if (!isAccess(n.callee) || n.callee.computed) return;
		const name = keyName({ key: n.callee.property } as B.Node) ?? '';
		const list = n.callee.object;
		if (TAKES.test(name)) {
			const { type } = this.receivers.declaredAs(list);
			for (const a of n.arguments) give(type, a.type === 'SpreadElement' ? a.argument : a);
		}
		const by = WALKS.test(name) && n.arguments[0] ? this.functionOf(n.arguments[0]) : null;
		const p = by && (by as B.Function).params?.[0];
		if (p) give(annotationOf(p.type === 'AssignmentPattern' ? p.left : p), list);
	}
}

/** Whether a type says only fields: its objects are Dictionaries. */
function isRecord(t: B.TSInterfaceBody | B.TSTypeLiteral): boolean {
	const all = t.type === 'TSInterfaceBody' ? t.body : t.members;
	return (
		all.length > 0 &&
		!callSignature(t) &&
		!isActing(t) &&
		all.every((m) => m.type === 'TSPropertySignature' && keyName(m) !== null)
	);
}

/** Types that are written out are one type where they have the same members. */
const shapeOf = (t: B.TSTypeLiteral): string =>
	`{${t.members
		.map((m) => `${keyName(m)}${isOptional(m) ? '?' : ''}`)
		.sort()
		.join()}}`;
