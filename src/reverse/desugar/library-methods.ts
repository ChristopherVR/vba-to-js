// Library methods in terms of others that have a VBA form: `xs.toSorted(f)` is `[...xs].sort(f)`,
// `xs.flatMap(f)` is a call of ArrayFlat with `xs.map(f)`, `Object.hasOwn(o, k)` is
// `o.hasOwnProperty(k)`. A name that the program gives a member of its own is left alone.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { fileNamesOf } from './globals';
import { Receivers } from './receivers';
import { call, find, id, member, rewrite } from './rewrite';
import { keyword, listOf, support } from './support-call';

const number = (value: number): B.NumericLiteral =>
	({ type: 'NumericLiteral', value }) as B.NumericLiteral;
const list = (elements: readonly B.Node[]): B.ArrayExpression =>
	({ type: 'ArrayExpression', elements }) as B.ArrayExpression;
const copied = (o: B.Expression): B.Expression =>
	list([{ type: 'SpreadElement', argument: o } as B.SpreadElement]);

const ANY_LIST = listOf(keyword('Any'));

type Args = B.CallExpression['arguments'];
type Rewriter = (o: B.Expression, args: Args) => B.Node | null;

/** Methods only arrays have. */
const METHODS: Readonly<Record<string, Rewriter>> = {
	// `a.concat(...lists)` adds what the lists hold, and what is no list as it is.
	concat: (o, args) => {
		const isOpen = (a: B.Node): a is B.SpreadElement =>
			a.type === 'SpreadElement' && a.argument.type !== 'ArrayExpression';
		if (!args.some(isOpen) || /^(?:String|Template)Literal$/.test(o.type)) return null;
		const joined = (a: B.SpreadElement): B.Expression =>
			support('ArrayFlat', [copied(a.argument), number(1)], ANY_LIST) as B.Expression;
		return call(
			member(o, 'concat'),
			args.map((a) => (isOpen(a) ? joined(a) : a)),
		);
	},
	flat: (o, [depth]) => support('ArrayFlat', [o, depth ?? number(1)], ANY_LIST),
	flatMap: (o, args) => support('ArrayFlat', [call(member(o, 'map'), args), number(1)], ANY_LIST),
	toSorted: (o, args) => call(member(copied(o), 'sort'), args),
	toReversed: (o) => call(member(copied(o), 'reverse'), []),
	toSpliced: (o, [start, count, ...items]) =>
		start && count ? support('ArrayToSpliced', [o, start, count, list(items)], ANY_LIST) : null,
	with: (o, args) => (args.length === 2 ? support('ArrayWith', [o, ...args], ANY_LIST) : null),
};

/** Functions of the library's objects, by `Object.name`. */
const STATICS: Readonly<Record<string, (args: Args) => B.Node | null>> = {
	'Object.hasOwn': ([o, key]) =>
		o && key ? call(member(o as B.Expression, 'hasOwnProperty'), [key]) : null,
	'Object.groupBy': ([items, f]) => (items && f ? support('GroupBy', [items, f]) : null),
	'Number.parseFloat': (args) => call(id('parseFloat'), args),
	'Number.parseInt': (args) => call(id('parseInt'), args),
	'Number.isSafeInteger': ([n]) => (n ? support('IsSafeInteger', [n], keyword('Boolean')) : null),
};

const FUNCTIONS: Readonly<Record<string, (args: Args) => B.Node | null>> = {
	structuredClone: ([value]) => (value ? support('Clone', [value]) : null),
	encodeURIComponent: ([text]) => encoded(text, "-_.!~*'()"),
	encodeURI: ([text]) => encoded(text, "-_.!~*'();/?:@&=+$,#"),
	decodeURIComponent: ([text]) => (text ? support('UriDecode', [text], keyword('String')) : null),
	decodeURI: ([text]) => (text ? support('UriDecode', [text], keyword('String')) : null),
	btoa: ([text]) =>
		text ? support('ToBase64', [call(id('String'), [text])], keyword('String')) : null,
	atob: ([text]) =>
		text ? support('FromBase64', [call(id('String'), [text])], keyword('String')) : null,
	Array: (args) => ({ type: 'NewExpression', callee: id('Array'), arguments: args }) as B.Node,
};

const encoded = (text: Args[number] | undefined, kept: string): B.Node | null =>
	text
		? support(
				'UriEncode',
				[call(id('String'), [text]), { type: 'StringLiteral', value: kept } as B.StringLiteral],
				keyword('String'),
			)
		: null;

/** VBA has no infinity. The largest number its editor keeps as written does for comparisons. */
const LARGEST = 1.79769313486231e308;

const CONSTANTS: Readonly<Record<string, number>> = {
	MAX_SAFE_INTEGER: 9007199254740991,
	MIN_SAFE_INTEGER: -9007199254740991,
	EPSILON: 2 ** -52,
	MAX_VALUE: LARGEST,
	MIN_VALUE: 5e-324,
	Infinity: LARGEST,
	POSITIVE_INFINITY: LARGEST,
	NEGATIVE_INFINITY: -LARGEST,
};

function constant(name: string): B.Node | undefined {
	if (name === 'NaN') return support('NotANumber');
	const value = of(CONSTANTS, name);
	if (value === undefined) return undefined;
	return value < 0
		? ({ type: 'UnaryExpression', operator: '-', argument: number(-value) } as B.Node)
		: number(value);
}

export function libraryMethods(project: Project): void {
	const own = membersOf(project);
	let receivers: Receivers | null = null;
	const isMaybeOwn = (e: B.Node): boolean =>
		(receivers ??= new Receivers(project, true)).of(plain(e)) !== 'other';
	for (const file of project.files) {
		const names = fileNamesOf(file);
		const isGlobal = (n: B.Node, name: string): boolean =>
			n.type === 'Identifier' && n.name === name && !names.has(name);
		rewrite(file.program, (n, parent, key) => {
			if (n.type === 'MemberExpression' && !n.computed && isGlobal(n.object, 'Number'))
				return n.property.type === 'Identifier' ? constant(n.property.name) : undefined;
			if (isGlobal(n, 'Infinity') || isGlobal(n, 'NaN')) {
				const isName =
					/^(?:property|key|label)$/.test(key) && !(parent as B.MemberExpression)?.computed;
				return isName ? undefined : constant((n as B.Identifier).name);
			}
			if (n.type === 'NewExpression' && isGlobal(n.callee, 'Array') && n.arguments.length > 1)
				return list(n.arguments);
			if (n.type !== 'CallExpression') return;
			const c = n.callee;
			if (c.type === 'Identifier')
				return (isGlobal(c, c.name) && of(FUNCTIONS, c.name)?.(n.arguments)) || undefined;
			if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier') return;
			const { name } = c.property;
			if (c.object.type === 'Identifier' && isGlobal(c.object, c.object.name)) {
				const made = of(STATICS, `${c.object.name}.${name}`)?.(n.arguments);
				if (made) return made;
			}
			if (own.has(name) && isMaybeOwn(c.object)) return;
			// `hooks.unshift(...more);` (As a value it is the new length, which `splice` does not give.)
			const isOpen = n.arguments.some((a) => a.type === 'SpreadElement');
			if (name === 'unshift' && isOpen && parent?.type === 'ExpressionStatement')
				return call(member(c.object as B.Expression, 'splice'), [
					number(0),
					number(0),
					...n.arguments,
				]);
			return of(METHODS, name)?.(c.object as B.Expression, n.arguments) ?? undefined;
		});
	}
}

const of = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined =>
	Object.hasOwn(table, name) ? table[name] : undefined;

/** `Object.is(a, b)`, before the passes that look for what is compared with NaN. */
export function sameValues(project: Project): void {
	for (const file of project.files) {
		const names = fileNamesOf(file);
		rewrite(file.program, (n) => {
			if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return undefined;
			const { object, property } = n.callee;
			if (object.type !== 'Identifier' || object.name !== 'Object' || names.has('Object'))
				return undefined;
			if (n.callee.computed || property.type !== 'Identifier' || property.name !== 'is')
				return undefined;
			const [a, b] = n.arguments;
			return (a && b && same(a, b)) ?? undefined;
		});
	}
}

/** (Two that are not a number, or 0 and -0, are the only values that `===` tells otherwise.) */
function same(a: Args[number], b: Args[number]): B.Node | null {
	const isNaNName = (n: B.Node): boolean => n.type === 'Identifier' && n.name === 'NaN';
	if (isNaNName(b)) return call(member(id('Number'), 'isNaN'), [a]);
	if (isNaNName(a)) return call(member(id('Number'), 'isNaN'), [b]);
	if ([a, b].some((n) => n.type === 'UnaryExpression' && n.operator === '-')) return null;
	return { type: 'BinaryExpression', operator: '===', left: a, right: b } as B.BinaryExpression;
}

/** The names of the members that classes, interfaces and object literals of the program have. */
export function membersOf(project: Project): Set<string> {
	const out = new Set<string>();
	for (const { program } of project.files)
		for (const n of find(program, (_): _ is B.Node => true)) {
			if (
				!/^(?:Class\w*|Object|TS)(?:Method|Property|MethodSignature|PropertySignature)$/.test(
					n.type,
				)
			)
				continue;
			const { key } = n as B.ObjectProperty;
			if (key.type === 'Identifier') out.add(key.name);
		}
	return out;
}
