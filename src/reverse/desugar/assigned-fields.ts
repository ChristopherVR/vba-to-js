// Fields of plain JavaScript classes, which nothing declares: `this.lines = []` in a constructor or
// a method, `box.label = 'x'` outside. VBA knows only declared ones, so the class gets them.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { membersOf, Receivers, type Holder } from './receivers';
import { find, id, isFunction, keyName, rewrite, typed } from './rewrite';

/** What every object has. */
const OF_OBJECTS =
	/^(?:constructor|hasOwnProperty|isPrototypeOf|prototype|toLocaleString|toString|valueOf|__proto__)$/;

type Class = B.ClassDeclaration | B.ClassExpression;

const isClass = (n: B.Node): n is Class =>
	n.type === 'ClassDeclaration' || n.type === 'ClassExpression';

export function assignedFields(project: Project): void {
	const classes = project.files.flatMap(({ program }) => find(program, isClass));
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
			...(!always && { optional: true }),
		} as unknown as B.ClassProperty);
	};
	const isOpen = project.files.some((f) => f.untyped);
	const reading: [Class, string][] = [];
	// A class above others first, so that they share its fields.
	for (const c of [...classes].sort((a, b) => above(a).length - above(b).length))
		for (const m of [...c.body.body].sort((a, b) => Number(isMade(b)) - Number(isMade(a)))) {
			if ((m as B.ClassMethod).static) continue;
			const top = new Set<B.Node>(
				isMade(m) ? m.body.body.map((s) => storeOf(s)).filter((s) => !!s) : [],
			);
			rewrite({ type: 'File', body: [m] } as unknown as B.Node, (n) => {
				if (n !== m && (isClass(n) || (isFunction(n) && n.type !== 'ArrowFunctionExpression')))
					return false;
				const name = n.type === 'AssignmentExpression' ? onThis(n.left) : null;
				if (name) declare(c, name, top.has(n));
				// (What only `Object.assign(this, data)` gives the object, or nothing at all.)
				const read = (isOpen || above(c).some(isFilled)) && isWhole(c) ? onThis(n) : null;
				if (read && !OF_OBJECTS.test(read)) reading.push([c, read]);
				return undefined;
			});
		}
	for (const [c, name] of reading) if (!classes.some((k) => has(k, name))) declare(c, name, false);
	for (const c of classes) holders(c, byName);
	if (!classes.length) return;
	const outside: B.MemberExpression[] = [];
	const reads = new Set<B.Node>();
	for (const { program } of project.files)
		rewrite(program, (n, parent, key) => {
			if (n.type !== 'MemberExpression' || n.computed || onThis(n)) return;
			if (key === 'left' && parent?.type === 'AssignmentExpression') outside.push(n);
			else if (!/^(?:callee|argument|object|left)$/.test(key)) reads.add(n);
		});
	if (!outside.length && !reads.size) return;
	const receivers = new Receivers(project, true);
	const classOf = (e: B.Node): Class | null => {
		const c = receivers.of(e);
		return c && c !== 'other' && isClass(c) && isWhole(c) ? c : null;
	};
	for (const { object, property } of outside) {
		const c = classOf(object);
		if (c) declare(c, keyName({ key: property } as B.Node) ?? '', false);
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
			if (!above(c).some(isFilled)) return id('undefined');
			declare(c, name, false);
			return undefined;
		});
}

/** Whether `Object.assign(this, data)` gives the objects fields that only the data names. */
const isFilled = (c: Class): boolean =>
	find(c, (n): n is B.CallExpression => n.type === 'CallExpression').some(
		({ callee: f, arguments: [to] }) =>
			f.type === 'MemberExpression' &&
			f.object.type === 'Identifier' &&
			f.object.name === 'Object' &&
			keyName({ key: f.property } as B.Node) === 'assign' &&
			to?.type === 'ThisExpression',
	);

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
		if (names.size !== 1 || !name || (name !== 'Function' && !known.has(name))) continue;
		const hasNull = values.some((v) => v.type === 'NullLiteral');
		const type = { type: 'TSTypeReference', typeName: id(name) } as B.TSTypeReference;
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
