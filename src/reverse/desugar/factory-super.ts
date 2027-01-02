// The class factory that gives each method a `this._super` (see class-factories.ts).
import type * as B from '@babel/types';
import { isMember, memberName, nameOf } from './constructor-bodies';
import type { Expanded, Written } from './factory-calls';
import { assignmentOf } from './factory-parts';
import { call, copyOf, find, id, keyName, member, rewrite, variable } from './rewrite';
import { code } from './steps/code';

/** `this._super(a)` in a method, as the call of the one that it stands in for. */
function callsSuper(props: B.ObjectExpression, base: string): void {
	for (const p of props.properties) {
		const f = p.type === 'ObjectProperty' ? p.value : p;
		const name = keyName(p);
		if (name === null) continue;
		const isIt = (n: B.Node): boolean =>
			isMember(n) && n.object.type === 'ThisExpression' && memberName(n) === '_super';
		rewrite(f, (n) => {
			if (n.type !== 'CallExpression' || !isMember(n.callee)) return undefined;
			const above = member(member(id(base), 'prototype'), name);
			if (isIt(n.callee))
				return {
					...n,
					...call(member(above, 'call'), [{ type: 'ThisExpression' } as never, ...n.arguments]),
				};
			return isIt(n.callee.object)
				? ({ ...n, callee: { ...n.callee, object: above } } as B.Node)
				: undefined;
		});
	}
}

/** The function that gives each method a `this._super`, by which it reaches the one it replaces. */
export function withSuper(
	f: Written,
	name: string,
	on: B.Identifier | null,
	args: readonly B.Node[],
): Expanded | null {
	const [props, more] = args;
	// (`this.init.apply(this, arguments)` says what makes the objects, and nothing else does.)
	const starts = find(f.body, (n): n is B.CallExpression => {
		const at = n.type === 'CallExpression' && isMember(n.callee) ? n.callee : null;
		const isGiven = n.type === 'CallExpression' && nameOf(n.arguments[1]) === 'arguments';
		return isGiven && !!at && isMember(at.object) && at.object.object.type === 'ThisExpression';
	});
	const [start] = starts;
	const init =
		start && memberName((start.callee as B.MemberExpression).object as B.MemberExpression);
	if (!init || starts.length > 1) return null;
	if (!on || props?.type !== 'ObjectExpression' || more) return null;
	const base = on.name;
	const own = copyOf(props);
	callsSuper(own, base);
	const body = code(
		`$name = function () { if (this.$init) this.$init.apply(this, arguments); };
		$name.prototype = Object.create($base.prototype);
		Object.assign($name.prototype, $own);`,
		{ name, base, own, init },
	);
	const [first, ...rest] = body;
	const a = assignmentOf(first);
	if (!a) return null;
	return { body: [variable('const', name, a.right), ...rest], base, inherits: [base] };
}
