// Fields of plain JavaScript classes, which nothing declares: `this.lines = []` in a constructor or
// a method, `box.label = 'x'` outside. VBA knows only declared ones, so the class gets them.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { returnsValue } from '../function-shape';
import type { Project } from './files';
import { storedKeys, storesKeys } from './keyed-fields';
import { membersOf, Receivers, type Holder } from './receivers';
import { block, copyOf, find, id, isFunction, keyName, rewrite, typed } from './rewrite';
import { valuesOf } from './variable-values';
import { code } from './steps/code';
import { keyword } from './support-call';

/** What every object has. */
const OF_OBJECTS =
	/^(?:constructor|hasOwnProperty|isPrototypeOf|prototype|toLocaleString|toString|valueOf|__proto__)$/;

type Class = B.ClassDeclaration | B.ClassExpression;

const isClass = (n: B.Node): n is Class =>
	n.type === 'ClassDeclaration' || n.type === 'ClassExpression';

export function assignedFields(project: Project): void {
	const homes = new Map<Class, B.Node>();
	for (const { program } of project.files)
		for (const c of find(program, isClass)) homes.set(c, program);
	const classes = [...homes.keys()];
	const byName = new Map(classes.flatMap((c) => (c.id ? [[c.id.name, c] as const] : [])));
	const above = (c: Class): Class[] => {
		const out: Class[] = [];
		for (let at: Class | undefined = c; at && !out.includes(at);) {
			out.push(at);
			at = at.superClass?.type === 'Identifier' ? byName.get(at.superClass.name) : undefined;
		}
		return out;
	};
	const has = (c: Class, name: string): boolean => above(c).some((k) => memberNames(k).has(name));
	/** Whether everything that an object of the class has is in the program. */
	const isWhole = (c: Class): boolean =>
		above(c).every((k) => !k.superClass || byName.has(superOf(k)));
	const declare = (c: Class, name: string, always: boolean): void => {
		if (has(c, name) || /^(?:prototype|constructor|__proto__)$/.test(name)) return;
		// (An error has these already.)
		if (!isWhole(c) && /^(?:message|name|stack|cause)$/.test(name)) return;
		const at = c.body.body.filter(isField).length;
		c.body.body.splice(at, 0, {
			...{ type: 'ClassProperty', key: id(name), value: null, static: false, computed: false },
			...(!always && { optional: true, added: true }),
		} as unknown as B.ClassProperty);
	};
	const isOpen = project.files.some((f) => f.untyped);
	const reading: [Class, string][] = [];
	const asked: [Class, string][] = [];
	// A class above others first, so that they share its fields.
	for (const c of [...classes].sort((a, b) => above(a).length - above(b).length))
		for (const m of [...c.body.body].sort((a, b) => Number(isMade(b)) - Number(isMade(a)))) {
			if ((m as B.ClassMethod).static) continue;
			for (const key of storedKeys(m, homes.get(c) ?? m)) declare(c, key, false);
			const top = new Set<B.Node>(
				isMade(m) ? m.body.body.map((s) => storeOf(s)).filter((s) => !!s) : [],
			);
			rewrite({ type: 'File', body: [m] } as unknown as B.Node, (n) => {
				if (n !== m && (isClass(n) || (isFunction(n) && n.type !== 'ArrowFunctionExpression')))
					return false;
				for (const key of filledKeys(n)) declare(c, key, false);
				const name = n.type === 'AssignmentExpression' ? onThis(n.left) : null;
				if (name) declare(c, name, top.has(n));
				// `[this.major, this.minor] = parts;`
				if (n.type === 'AssignmentExpression' && /^(?:Array|Object)Pattern$/.test(n.left.type))
					for (const at of find(n.left, (x): x is B.MemberExpression => !!onThis(x)))
						declare(c, onThis(at) as string, false);
				// (What only `Object.assign(this, data)` gives the object, or nothing at all.)
				const read = (isOpen || above(c).some(isFilled)) && isWhole(c) ? onThis(n) : null;
				if (read && !OF_OBJECTS.test(read)) {
					reading.push([c, read]);
					if (isOpen && !has(c, read)) asked.push([c, read]);
				}
				return undefined;
			});
		}
	for (const [c, name] of reading)
		if (!classes.some((k) => above(k).includes(c) && has(k, name))) declare(c, name, false);
	const made = new Set(
		asked.length
			? project.files.flatMap(({ program }) =>
					find(program, (n): n is B.NewExpression => n.type === 'NewExpression').map(
						(n) => (n.callee as B.Identifier).name as string | undefined,
					),
				)
			: [],
	);
	for (const [c, name] of asked) {
		if (has(c, name)) continue;
		const below = classes.filter((k) => k !== c && above(k).includes(c));
		const isMadeToo = made.has(c.id?.name);
		// (`this.kind ? this.kind() : 'plain'` of an object of the class itself)
		const isTested = isMadeToo && above(c).some((k) => testsMember(k, name));
		const isBelow = below.every(
			(k) =>
				has(k, name) ||
				(!made.has(k.id?.name) && below.some((d) => d !== k && above(d).includes(k))),
		);
		fromBelow(c, name, below, isBelow && !isTested, isMadeToo);
	}
	// `Object.assign(new Rect(5, 5), { label: 'big' })`
	for (const { program } of project.files)
		for (const n of find(program, (x): x is B.CallExpression => x.type === 'CallExpression')) {
			const c = byName.get(ofClass(plain(n.arguments[0] ?? n)) ?? '');
			if (c && isWhole(c)) for (const key of addedKeys(n)) declare(c, key, false);
		}
	for (const c of classes) holders(c, byName);
	if (!classes.length) return;
	const outside: B.MemberExpression[] = [];
	const reads = new Set<B.Node>();
	for (const { program } of project.files)
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'MemberExpression' || n.computed || onThis(n)) return;
			if (key === 'left' && parent?.type === 'AssignmentExpression') outside.push(n);
			else if (
				!/^(?:callee|argument|object)$/.test(key) &&
				!(key === 'left' && /^(?:Assignment|For)/.test(parent?.type ?? ''))
			)
				reads.add(n);
		});
	if (!outside.length && !reads.size) return;
	const receivers = new Receivers(project, true);
	const classOf = (e: B.Node): Class | null => {
		const c = receivers.of(e);
		return c && c !== 'other' && isClass(c) && isWhole(c) ? c : null;
	};
	const values = valuesOf(project);
	const madeIn = (e: B.Node): Class[] =>
		values(e).flatMap((v) => byName.get(ofClass(plain(v)) ?? '') ?? []);
	/** What objects of a kind that nothing tells get: `parts[i].parent = this`. */
	const unsaid = new Set<string>();
	for (const { object, property } of outside) {
		const c = classOf(object);
		const name = keyName({ key: property } as B.Node) ?? '';
		if (c) declare(c, name, false);
		else if (isOpen && !receivers.of(object)) {
			unsaid.add(name);
			// `let n = map.get(k); if (!n) n = new Entry(k); n.expires = 5;`
			for (const k of madeIn(object)) if (isWhole(k)) declare(k, name, false);
		}
	}
	// `box.label` of an object that never gets one is undefined.
	for (const { program } of project.files)
		rewrite(program, (n) => {
			if (!reads.has(n)) return undefined;
			const { object, property } = n as B.MemberExpression;
			const name = keyName({ key: property } as B.Node) ?? '';
			if (object.type !== 'Identifier' || OF_OBJECTS.test(name)) return undefined;
			const c = classOf(object);
			// (Where no class has it: a test may have told that the object is of another one.)
			if (!c || classes.some((k) => has(k, name))) return undefined;
			if (unsaid.has(name)) declare(above(c).at(-1) as Class, name, false);
			else if (!above(c).some(isFilled)) return id('undefined');
			else declare(c, name, false);
			return undefined;
		});
}

/** Whether a class reads a member of `this` other than to call it. */
function testsMember(c: Class, name: string): boolean {
	let found = false;
	rewrite(c, (n, parent) => {
		const isCalled = parent?.type === 'CallExpression' && parent.callee === n;
		found ||= !isCalled && onThis(n) === name;
	});
	return found;
}

/** `this.sound()` and `this.sides` of a class whose subclasses have them: VBA asks the class too. */
function fromBelow(
	c: Class,
	name: string,
	below: readonly Class[],
	isAlways: boolean,
	isMadeToo: boolean,
): void {
	const found = below.flatMap((k) =>
		k.body.body.flatMap((m) =>
			keyName(m) === name && !(m as B.ClassMethod).static ? [{ k, m }] : [],
		),
	);
	const [first] = found;
	if (!first) return;
	if (found.every(({ m }) => m.type === 'ClassProperty' && !m.value)) {
		for (const { k, m } of found) k.body.body.splice(k.body.body.indexOf(m), 1);
		// (Only the objects that get it have it.)
		const field = { ...(first.m as B.ClassProperty), optional: true, added: true };
		c.body.body.splice(c.body.body.filter(isField).length, 0, field);
		return;
	}
	// `this.defaults` of a class whose subclasses say what they are.
	if (found.every(({ m }) => m.type === 'ClassProperty')) {
		const field = { ...(first.m as B.ClassProperty), value: null, optional: true, added: true };
		c.body.body.splice(c.body.body.filter(isField).length, 0, field);
		return;
	}
	const isMethod = (m: B.Node): m is B.ClassMethod =>
		m.type === 'ClassMethod' && m.kind === 'method';
	const methods = found.map(({ m }) => m);
	if (!methods.every(isMethod)) return;
	const gives = methods.some((m) => !!m.returnType || returnsValue(m));
	if (gives) for (const m of methods) if (!returnsValue(m)) m.returnType ??= typed(keyword('Any'));
	const [most] = [...methods].sort((a, b) => b.params.length - a.params.length);
	const { params, key, returnType } = copyOf(
		most as B.Node as B.Expression,
	) as B.Node as B.ClassMethod;
	// (An object of the class itself has no such method.)
	if (isAlways && isMadeToo) {
		const [fails] = code(`throw new TypeError('this.${name} is not a function');`);
		const body = block([fails as B.Statement]);
		c.body.body.push({
			...{ type: 'ClassMethod', kind: 'method', static: false, computed: false },
			...{ key, params, body, ...(returnType && { returnType }) },
		} as unknown as B.ClassMethod);
		return;
	}
	c.body.body.push({
		...{ type: 'TSDeclareMethod', kind: 'method', static: false, computed: false },
		...(isAlways ? { abstract: true } : { optional: true }),
		...{
			key,
			params,
			returnType:
				returnType ??
				typed(gives ? keyword('Any') : ({ type: 'TSVoidKeyword' } as B.TSVoidKeyword)),
		},
	} as unknown as B.TSDeclareMethod);
}

const isAssign = ({ callee: f }: B.CallExpression): boolean =>
	f.type === 'MemberExpression' &&
	f.object.type === 'Identifier' &&
	f.object.name === 'Object' &&
	keyName({ key: f.property } as B.Node) === 'assign';

const isFill = (n: B.CallExpression): boolean =>
	isAssign(n) && n.arguments[0]?.type === 'ThisExpression';

/** Whether it fills the object from something that no literal tells: `Object.assign(this, data)`. */
export const fillsUnknown = (m: B.Node): boolean =>
	find(m, (n): n is B.CallExpression => n.type === 'CallExpression').some(
		(n) =>
			isFill(n) &&
			n.arguments
				.slice(1)
				.some((a) => a.type !== 'ObjectExpression' || a.properties.some((p) => keyName(p) === null)),
	);

/** The names in `Object.assign(this, { type, value })`. */
const filledKeys = (n: B.Node): string[] =>
	n.type === 'CallExpression' && isFill(n) ? addedKeys(n) : [];

const addedKeys = (n: B.CallExpression): string[] =>
	isAssign(n)
		? n.arguments.flatMap((a) =>
				a.type === 'ObjectExpression' ? a.properties.flatMap((p) => keyName(p) ?? []) : [],
			)
		: [];

/** Whether `Object.assign(this, data)`, or a store into `this[name]`, gives the objects fields that only the data names. */
const isFilled = (c: Class): boolean =>
	storesKeys(c) || find(c, (n): n is B.CallExpression => n.type === 'CallExpression').some(isFill);

/** `Box` of `new Box(...)`. */
const ofClass = (v: B.Node): string | null =>
	v.type === 'NullLiteral'
		? 'null'
		: v.type === 'NewExpression' && v.callee.type === 'Identifier'
			? v.callee.name
			: null;

/** Fields that only ever get functions, or objects of one class, are said to hold that. */
function holders(c: Class, known: ReadonlyMap<string, unknown>): void {
	const given = new Map<string, B.Expression[]>();
	for (const e of find(c, (n): n is B.AssignmentExpression => n.type === 'AssignmentExpression')) {
		const name = onThis(e.left);
		if (name) given.set(name, [...(given.get(name) ?? []), e.right]);
	}
	for (const m of c.body.body) {
		if (m.type !== 'ClassProperty' || m.typeAnnotation || m.static) continue;
		const values = [...(given.get(keyName(m) ?? '') ?? []), ...(m.value ? [m.value] : [])].map(
			plain,
		);
		const names = new Set(values.map((v) => (isFunction(v) ? 'Function' : ofClass(v))));
		names.delete('null');
		const [name] = names;
		if (names.size !== 1 || !name) continue;
		const any = { type: 'TSAnyKeyword' } as B.TSAnyKeyword;
		// (`new Map<string, number>()` says itself what it holds.)
		const isSaid = values.some((v) => !!(v as B.NewExpression).typeParameters);
		const holds = isSaid ? null : name === 'Map' ? [any, any] : name === 'Set' ? [any] : null;
		if (name !== 'Function' && !known.has(name) && !holds) continue;
		const hasNull = values.some((v) => v.type === 'NullLiteral');
		const type = {
			...{ type: 'TSTypeReference', typeName: id(name) },
			...(holds &&
				!known.has(name) && {
					typeParameters: { type: 'TSTypeParameterInstantiation', params: holds },
				}),
		} as unknown as B.TSTypeReference;
		m.typeAnnotation = typed(
			hasNull
				? ({ type: 'TSUnionType', types: [type, { type: 'TSNullKeyword' }] } as B.TSUnionType)
				: type,
		);
	}
}

/** What a class declares, the parameters of its constructor that are fields too. */
function memberNames(c: Class): Set<string | null> {
	const made = c.body.body.find(isMade)?.params ?? [];
	return new Set([
		...membersOf(c as Holder).map(keyName),
		...made.flatMap((p) => {
			if (p.type !== 'TSParameterProperty') return [];
			const at = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
			return at.type === 'Identifier' ? [at.name] : [];
		}),
	]);
}

const superOf = ({ superClass: s }: Class): string => (s?.type === 'Identifier' ? s.name : '');

const isMade = (m: B.Node): m is B.ClassMethod =>
	m.type === 'ClassMethod' && m.kind === 'constructor';

const isField = (m: B.Node): boolean => m.type === 'ClassProperty';

/** The store that a statement is. */
const storeOf = (s: B.Statement): B.Node | null =>
	s.type === 'ExpressionStatement' && s.expression.type === 'AssignmentExpression'
		? s.expression
		: null;

/** The name of a member of `this`. */
function onThis(e: B.Node): string | null {
	const at = plain(e);
	if (at.type !== 'MemberExpression' || at.computed) return null;
	return at.object.type === 'ThisExpression' && at.property.type === 'Identifier'
		? at.property.name
		: null;
}
