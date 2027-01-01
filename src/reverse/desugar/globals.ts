// Globals that say in another way what a VBA project has: `globalThis.x` is `x`, a module loaded with
// `require('./x')` or `import('./x')` is there from the start, a WeakRef is the object itself, and
// `Reflect.get(o, k)` is `o[k]`. Symbols are in symbols.ts, text run as code in constant-code.ts.
import type * as B from '@babel/types';
import { locals } from './async-names';
import { declared, type HandFile, type Project } from './files';
import { call, exported, find, id, isFunction, member, rewrite, store, variable } from './rewrite';
import { Loaded } from './module-loads';
import { keyword, listOf, support } from './support-call';

/** Globals the writers know, which `globalThis` holds. */
const KNOWN = new Set(
	(
		'Array BigInt Boolean Date Error Function Infinity Intl JSON Map Math NaN Number Object Promise ' +
		'Proxy Reflect RegExp Set String Symbol WeakMap WeakRef WeakSet clearInterval clearTimeout ' +
		'console decodeURIComponent encodeURIComponent eval fetch isFinite isNaN parseFloat parseInt ' +
		'atob btoa queueMicrotask setInterval setTimeout undefined'
	).split(' '),
);

export const uncast = (e: B.Node): B.Node =>
	/^(?:TS(?:As|NonNull|Satisfies)|Parenthesized)Expression$|^TSTypeAssertion$/.test(e.type)
		? uncast((e as B.TSAsExpression).expression)
		: e;

/** The names a file or a function in it declares, which hide the globals of the same name. */
export function ownNamesOf(file: HandFile): Set<string> {
	const out = fileNamesOf(file);
	for (const f of find(file.program, isFunction)) for (const name of locals(f)) out.add(name);
	return out;
}

/** The names a file declares outside its functions. */
export function fileNamesOf({ program }: HandFile): Set<string> {
	const out = new Set<string>();
	for (const s of program.body) {
		const d = declared(s);
		// `declare function require(...)` tells the type of a global.
		if (d.type === 'TSDeclareFunction' || (d as { declare?: boolean }).declare) continue;
		if (s.type === 'ImportDeclaration') for (const i of s.specifiers) out.add(i.local.name);
		if ('id' in d && d.id?.type === 'Identifier') out.add(d.id.name);
		if (d.type === 'VariableDeclaration')
			for (const v of d.declarations)
				for (const i of find(v.id, (n): n is B.Identifier => n.type === 'Identifier'))
					out.add(i.name);
	}
	return out;
}

const memberKey = (e: B.MemberExpression): string | null => {
	if (!e.computed) return (e.property as B.Identifier).name;
	return e.property.type === 'StringLiteral' ? e.property.value : null;
};

export function globals(project: Project): void {
	shared(project);
	const weak = project.files.some(({ program }) =>
		find(program, (n): n is B.Identifier => n.type === 'Identifier').some(
			(i) => i.name === 'WeakRef',
		),
	);
	for (const file of project.files) {
		const own = ownNamesOf(file);
		if (weak && !own.has('WeakRef')) weakRefs(project, file);
		if (!own.has('Reflect')) reflect(project, file);
		new Loaded(project, file, own).replace();
	}
}

/** `globalThis.x`: the global x, or a variable of the program that code gives a value through it. */
function shared(project: Project): void {
	const isGlobal = (e: B.Node): boolean => {
		const o = uncast(e);
		return o.type === 'Identifier' && o.name === 'globalThis';
	};
	const stored = new Map<string, { file: HandFile; name: string }>();
	for (const file of project.files)
		rewrite(file.program, (n) => {
			if (n.type !== 'AssignmentExpression' || n.left.type !== 'MemberExpression') return;
			const key = isGlobal(n.left.object) ? memberKey(n.left) : null;
			if (key === null || KNOWN.has(key) || stored.has(key)) return;
			stored.set(key, { file, name: project.names.fresh(key) });
		});
	const users = new Map<HandFile, Set<string>>();
	for (const file of project.files) {
		const own = ownNamesOf(file);
		rewrite(file.program, (n) => {
			if (n.type !== 'MemberExpression' || !isGlobal(n.object)) return;
			const key = memberKey(n);
			if (key === null) return;
			const kept = stored.get(key);
			if (kept) {
				users.set(file, (users.get(file) ?? new Set()).add(kept.name));
				return id(kept.name);
			}
			return KNOWN.has(key) && !own.has(key) ? id(key) : undefined;
		});
	}
	for (const { file, name } of stored.values()) {
		project.note(
			file,
			file.program,
			`A property given to globalThis is a public variable of this module, ${name}`,
		);
		const type = { type: 'TSAnyKeyword' } as B.TSAnyKeyword;
		const at = file.program.body.findIndex((s) => s.type !== 'ImportDeclaration');
		file.program.body.splice(Math.max(at, 0), 0, exported(variable('let', name, null, type)));
	}
	for (const [user, names] of users)
		for (const { file, name } of stored.values())
			if (names.has(name)) project.share(file, user, [name]);
}

/** `new WeakRef(o)` is o, and so is `r.deref()`: VBA frees an object with its last reference. */
function weakRefs(project: Project, file: HandFile): void {
	const methods = project
		.classes()
		.some(({ node }) =>
			node.body.body.some(
				(m) => 'key' in m && m.key?.type === 'Identifier' && m.key.name === 'deref',
			),
		);
	rewrite(file.program, (n) => {
		if (n.type === 'NewExpression' && n.callee.type === 'Identifier') {
			if (n.callee.name !== 'WeakRef' || n.arguments.length !== 1) return;
			project.note(
				file,
				n,
				'A WeakRef is the object itself, a strong reference: the object lives as long as the reference, and deref always gives it',
			);
			return n.arguments[0] as B.Expression;
		}
		if (n.type === 'TSTypeReference' && n.typeName.type === 'Identifier')
			return n.typeName.name === 'WeakRef' ? n.typeParameters?.params[0] : undefined;
		if (n.type !== 'CallExpression' && n.type !== 'OptionalCallExpression') return;
		const { callee } = n;
		if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') return;
		if (methods || callee.computed || n.arguments.length) return;
		return (callee.property as B.Identifier).name === 'deref' ? callee.object : undefined;
	});
}

const at = (object: B.Expression, key: B.Expression): B.MemberExpression =>
	({ ...member(object, ''), property: key, computed: true }) as B.MemberExpression;

/** The methods of Reflect that say what an operator does. */
function reflect(project: Project, file: HandFile): void {
	const classes = new Set(project.classes().map((c) => c.name));
	rewrite(file.program, (n, parent) => {
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression' || n.callee.computed)
			return;
		const { object, property } = n.callee;
		if (object.type !== 'Identifier' || object.name !== 'Reflect') return;
		const [a, b, c] = n.arguments as B.Expression[];
		if (!a || n.arguments.some((x) => x.type === 'SpreadElement')) return;
		const alone = parent?.type === 'ExpressionStatement';
		switch ((property as B.Identifier).name) {
			case 'get':
				return b && at(a, b);
			case 'set': {
				if (!b || !c) return;
				return alone ? store(at(a, b), c) : support('ReflectSet', [a, b, c]);
			}
			case 'has':
				return b && ({ type: 'BinaryExpression', operator: 'in', left: b, right: a } as B.Node);
			case 'deleteProperty': {
				if (!b) return;
				const gone = {
					type: 'UnaryExpression',
					operator: 'delete',
					prefix: true,
					argument: at(a, b),
				} as B.UnaryExpression;
				return alone ? gone : support('ReflectDelete', [a, b]);
			}
			case 'ownKeys':
				return support('KeysOf', [a], listOf(keyword('Any')));
			case 'apply':
				return c && applied(a, b as B.Expression, c);
			case 'construct':
				if (a.type !== 'Identifier' || !classes.has(a.name) || b?.type !== 'ArrayExpression')
					return;
				return { type: 'NewExpression', callee: a, arguments: b.elements } as B.NewExpression;
			default:
				return;
		}
	});
}

/** `Reflect.apply(f, self, args)` as a call, when self is nothing or the object the method is on. */
function applied(
	f: B.Expression,
	self: B.Expression,
	args: B.Expression,
): B.Expression | undefined {
	const none =
		self.type === 'NullLiteral' || (self.type === 'Identifier' && self.name === 'undefined');
	const same =
		f.type === 'MemberExpression' &&
		f.object.type === self.type &&
		(self.type === 'ThisExpression' ||
			(self.type === 'Identifier' && self.name === (f.object as B.Identifier).name));
	if (f.type === 'MemberExpression' ? !same : !none) return undefined;
	const list =
		args.type === 'ArrayExpression'
			? (args.elements as B.Expression[])
			: [{ type: 'SpreadElement', argument: args } as B.SpreadElement];
	return call(f, list);
}
