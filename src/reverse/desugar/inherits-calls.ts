// Functions that give one constructor another as its base: `util.inherits(Dog, Animal)` of Node, the
// package of that name, and those that a program brings itself. All are read as `util.inherits`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf, ofPrototype } from './constructor-bodies';
import type { HandFile } from './files';
import { find, id, keyName, member, rewrite } from './rewrite';

/** `Transform.super_.call(this)` beside `util.inherits(Transform, Stream)`: the base by its name. */
function namedBases(program: B.Program): void {
	const isBase = (n: B.Node): n is B.MemberExpression => isMember(n) && memberName(n) === 'super_';
	if (!find(program, isBase).length) return;
	const bases = new Map<string, string>();
	for (const s of program.body) {
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		if (e?.type !== 'CallExpression' || e.arguments.length !== 2) continue;
		const called = isMember(e.callee) ? memberName(e.callee) : nameOf(e.callee);
		const [own, base] = e.arguments.map(nameOf);
		if (called === 'inherits' && own && base) bases.set(own, bases.has(own) ? '' : base);
	}
	rewrite(program, (n, parent) => {
		const base = isBase(n) ? bases.get(nameOf(n.object) ?? '') : undefined;
		const isStored = parent?.type === 'AssignmentExpression' && parent.left === n;
		return base && !isStored ? id(base) : undefined;
	});
}

/** `var inherits = require('util').inherits;`, `const { inherits } = require('util');` and the package. */
function isNodes({ id: to, init }: B.VariableDeclarator): boolean {
	const e = init ? plain(init) : null;
	const from = e && isMember(e) && memberName(e) === 'inherits' ? plain(e.object) : e;
	if (from?.type !== 'CallExpression' || nameOf(from.callee) !== 'require') return false;
	const [path] = from.arguments;
	if (path?.type !== 'StringLiteral') return false;
	const isUtil = /^(?:node:)?util$/.test(path.value);
	if (to.type === 'ObjectPattern') {
		const [p, other] = to.properties;
		const isIt = p?.type === 'ObjectProperty' && p.shorthand && keyName(p) === 'inherits';
		return isUtil && from === e && isIt && !other;
	}
	return nameOf(to) === 'inherits' && (from === e ? path.value === 'inherits' : isUtil);
}

/** `function extend(C, P) { C.prototype = Object.create(P.prototype); }` with its calls `extend(Dog, Animal);`. */
export function inheriting(
	{ program }: HandFile,
	isInheriting: (f: B.Node | null | undefined) => boolean,
): void {
	const made = new Set<string>();
	if (!find(program, (n): n is B.Node => ofPrototype(n) !== null).length) return;
	namedBases(program);
	// (A program that asks for `super_` has to find it.)
	const asks = (n: B.Node): boolean => isMember(n) && memberName(n) === 'super_';
	const isRead = find(program, (n): n is B.Node => asks(n)).length > 1;
	const isIt = (f: B.Node | null | undefined): boolean => !isRead && isInheriting(f);
	program.body = program.body.filter((s) => {
		if (s.type === 'FunctionDeclaration' && s.id && isIt(s)) {
			made.add(s.id.name);
			return false;
		}
		if (s.type !== 'VariableDeclaration') return true;
		s.declarations = s.declarations.filter((v) => {
			if (isNodes(v)) {
				made.add('inherits');
				return false;
			}
			const name = nameOf(v.id);
			if (name && isIt(v.init)) {
				made.add(name);
				return false;
			}
			// `var util = { inherits: function (C, P) { ... } };`
			if (!name || v.init?.type !== 'ObjectExpression') return true;
			v.init.properties = v.init.properties.filter((p) => {
				const isOne = p.type !== 'SpreadElement' && isIt(p.type === 'ObjectMethod' ? p : p.value);
				if (isOne) made.add(`${name}.${keyName(p)}`);
				return !isOne;
			});
			return true;
		});
		return s.declarations.length > 0;
	});
	if (!made.size) return;
	for (const s of program.body) {
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		if (e?.type !== 'CallExpression') continue;
		const f = e.callee;
		const name = isMember(f) ? `${nameOf(f.object)}.${memberName(f)}` : (nameOf(f) ?? '');
		// (As Node's `util.inherits(Dog, Animal)`.)
		if (made.has(name)) e.callee = member(id('util'), 'inherits');
	}
}
