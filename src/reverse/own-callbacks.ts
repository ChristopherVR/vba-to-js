// `x.map((v) => v + 1)` where a class of the program has a `map` of its own, and `x` is one of its
// objects or nothing tells what it is: the class takes the function as a value, so it is not written in place of the call.
import type * as B from '@babel/types';
import { find, isFunction, keyName } from './desugar/rewrite';
import type { ProgramInfo } from './program-info';
import { CALLBACK_METHODS, markValued } from './substitutes/inline-callbacks';

const lower = (name: string): string => name.toLowerCase();

/** The names of array methods under which the program keeps functions in its objects. */
function heldNames(programs: readonly B.Program[]): ReadonlySet<string> {
	const out = new Set<string>();
	const add = (name: string | null, value: B.Node | null | undefined): void => {
		if (name !== null && CALLBACK_METHODS.has(name) && value && isFunction(value)) out.add(name);
	};
	for (const p of programs)
		for (const n of find(p, (_): _ is B.Node => true)) {
			if (n.type === 'ObjectMethod') add(keyName(n), n);
			if (n.type === 'ObjectProperty') add(keyName(n), n.value);
			if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression')
				add(keyName({ key: n.left.property, computed: n.left.computed } as B.Node), n.right);
		}
	return out;
}

export function ownCallbacks(program: ProgramInfo, programs: readonly B.Program[]): void {
	const own = new Set<string>();
	for (const { members } of program.classes.values())
		for (const m of members.values())
			if (m.kind === 'method' && CALLBACK_METHODS.has(m.name)) own.add(m.name);
	const inObjects = heldNames(programs);
	if (!own.size && !inObjects.size) return;
	const isCall = (n: B.Node): n is B.CallExpression => n.type === 'CallExpression';
	for (const p of programs)
		for (const n of find(p, isCall)) {
			const c = n.callee;
			if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier') continue;
			const { name } = c.property;
			if (!own.has(name) && !inObjects.has(name)) continue;
			if (!n.arguments.some(isFunction)) continue;
			const t = program.statics.of(c.object);
			const has = !!t && !!program.classes.get(t.name.toLowerCase())?.members.has(lower(name));
			// (`const app = { find: (test) => ... };`)
			const isHeld = (inObjects.has(name) && t?.dict === 'record') || !!t?.shape?.field(name);
			if (!t || has || isHeld || (t.name === 'Variant' && !t.list && !t.array && !t.dict))
				markValued(n);
		}
}
