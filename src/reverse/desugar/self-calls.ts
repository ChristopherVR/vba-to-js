// A method that calls itself by the name of its function: `height: function h(n) { ... h.call(this,
// n.left) ... }`. The name is known only inside the function, so the call becomes the method's own:
// `this.height(n.left)`. Left alone where the program stores the method more than once, as the
// object may then have another one by that name.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { nameOf } from './name-index';
import { bindsThis, call, find, isFunction, keyName, member, rewrite } from './rewrite';

/** The key that a function is stored under, and the function. */
function methodOf(n: B.Node): { name: string; f: B.FunctionExpression } | null {
	const isField = n.type === 'ObjectProperty' || n.type === 'ClassProperty';
	const value = isField ? n.value : n.type === 'AssignmentExpression' ? n.right : null;
	const f = value && plain(value);
	if (f?.type !== 'FunctionExpression' || !f.id) return null;
	const to = n.type === 'AssignmentExpression' ? plain(n.left) : null;
	if (to && to.type !== 'MemberExpression') return null;
	const name = to ? nameOf(to.property, to.computed) : keyName(n);
	return name === null || !/^[A-Za-z_$][\w$]*$/.test(name) ? null : { name, f };
}

/** How often the program gives something by each name. */
function counts(programs: readonly B.Program[]): ReadonlyMap<string, number> {
	const out = new Map<string, number>();
	for (const p of programs)
		for (const n of find(p, (_): _ is B.Node => true)) {
			const isKept = /^(?:Object|Class)(?:Property|Method)$/.test(n.type);
			const to = n.type === 'AssignmentExpression' ? plain(n.left) : null;
			const name = isKept
				? keyName(n)
				: to?.type === 'MemberExpression'
					? nameOf(to.property, to.computed)
					: null;
			if (name !== null) out.set(name, (out.get(name) ?? 0) + 1);
		}
	return out;
}

/** Whether a name stands for something else in a part of the function. */
const isHidden = (f: B.FunctionExpression, name: string): boolean =>
	find(
		f.body,
		(n): n is B.Node =>
			(n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.id.name === name) ||
			(isFunction(n) && n.params.some((p) => p.type === 'Identifier' && p.name === name)),
	).length > 0 || f.params.some((p) => p.type === 'Identifier' && p.name === name);

export function selfCalls(programs: readonly B.Program[]): void {
	let known: ReadonlyMap<string, number> | null = null;
	for (const p of programs)
		for (const n of find(p, (_): _ is B.Node => true)) {
			const made = methodOf(n);
			if (!made) continue;
			const { name, f } = made;
			const own = f.id?.name ?? '';
			if (isHidden(f, own)) continue;
			known ??= counts(programs);
			if (known.get(name) !== 1) continue;
			rewrite(f.body, (c) => {
				// (Another function has a `this` of its own.)
				if (bindsThis(c)) return false;
				if (c.type !== 'CallExpression' || c.callee.type !== 'MemberExpression') return undefined;
				const { object, property } = c.callee;
				const isSelf = object.type === 'Identifier' && object.name === own;
				if (!isSelf || nameOf(property) !== 'call') return undefined;
				const [self, ...rest] = c.arguments;
				if (self?.type !== 'ThisExpression') return undefined;
				return call(member(self, name), rest);
			});
		}
}
