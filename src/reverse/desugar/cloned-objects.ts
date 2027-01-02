// `Object.create(Object.getPrototypeOf(shape))`: a new object of the class that an object has, as
// methods named `clone` make them, without running its constructor. The support module knows the
// classes of the program, and makes one of the same.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { HandFile } from './files';
import { isMember, memberName } from './methods';
import { nameOf } from './name-index';
import { call, copyOf, id, keyName, member, rewrite } from './rewrite';
import { keyword, support } from './support-call';

/** The arguments of `Object.create(...)` and others of `Object`. */
function ofObject(n: B.Node | null | undefined, name: string): readonly B.Node[] | null {
	const e = n && plain(n);
	if (e?.type !== 'CallExpression' || !isMember(e.callee) || e.callee.computed) return null;
	const isIt =
		memberName(e.callee) === name && /^(?:Object|Reflect)$/.test(nameOf(e.callee.object) ?? '');
	return isIt ? e.arguments : null;
}

/** The object whose prototype an expression is: `Object.getPrototypeOf(x)`, `x.constructor.prototype`. */
function likeOf(n: B.Node | null | undefined): B.Node | null {
	const [from] = ofObject(n, 'getPrototypeOf') ?? [];
	if (from) return plain(from);
	const e = n && plain(n);
	if (!isMember(e) || e.computed) return null;
	const key = keyName({ key: e.property } as B.Node);
	if (key === '__proto__') return plain(e.object);
	const c = plain(e.object);
	if (key !== 'prototype' || !isMember(c) || memberName(c) !== 'constructor') return null;
	return plain(c.object);
}

const isPlace = (n: B.Node): n is B.Expression =>
	n.type === 'ThisExpression' || n.type === 'Identifier';

export function clonedObjects(files: readonly HandFile[]): void {
	for (const { program } of files)
		rewrite(program, (n) => {
			const [like, more] = ofObject(n, 'create') ?? [];
			const from = likeOf(like);
			if (!from || !isPlace(from)) return undefined;
			const made = support('NewLike', [from], keyword('Any'));
			if (!more) return Object.assign(made, { loc: n.loc });
			// (`Object.create(proto, Object.getOwnPropertyDescriptors(x))` has the fields too.)
			const [of] = ofObject(more, 'getOwnPropertyDescriptors') ?? [];
			if (!of || nameOf(plain(of)) !== nameOf(from) || plain(of).type !== from.type)
				return undefined;
			const assign = member(id('Object'), 'assign');
			return Object.assign(call(assign, [made, copyOf(from)]), { loc: n.loc });
		});
}
