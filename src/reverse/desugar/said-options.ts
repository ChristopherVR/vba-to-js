// `const make = (options) => ({ ...base, ...options })` in plain JavaScript, where nothing says what
// `options` has: the calls do, when each of them is given an object that is written out.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { isMember, memberName } from './methods';
import { usesThis } from './object-members';
import { find, isFunction, keyName, rewrite } from './rewrite';
import type { Binding } from './steps/bindings';

export interface Said {
	/** The properties that some call gives; true for one that every call does. */
	readonly names: ReadonlyMap<string, boolean>;
	/** Those that are functions. */
	readonly functions: ReadonlySet<string>;
}

/** The name by which a function is called, when it has one. */
export function nameOfFunction(program: B.Program, f: B.Node): string | null {
	let out: string | null = null;
	rewrite(program, (n) => {
		if (n.type === 'FunctionDeclaration' && n === f) out = n.id?.name ?? null;
		if (n.type === 'VariableDeclarator' && n.init && plain(n.init) === f)
			out = n.id.type === 'Identifier' ? n.id.name : null;
	});
	return out;
}

/** What each call of a function gives one of its parameters; null where one is not to be seen. */
export function given(
	project: Project,
	name: string,
	place: number,
	isRest = false,
): (B.Node | null)[] | null {
	const out: (B.Node | null)[] = [];
	let isSeen = true;
	for (const { program } of project.files)
		rewrite(program, (n, parent, key) => {
			const isName = n.type === 'Identifier' && n.name === name;
			if (!parent || (!isName && !(isMember(n) && memberName(n) === name))) return;
			if (isName && /^(?:Im|Ex)port/.test(parent.type)) return;
			if (
				isName &&
				key === 'id' &&
				/^(?:FunctionDeclaration|VariableDeclarator)$/.test(parent.type)
			)
				return;
			// (The member is looked at itself.)
			if (isName && isMember(parent) && key === 'property' && !parent.computed) return;
			if (isName && key === 'key' && parent.type === 'ObjectProperty' && !parent.computed) return;
			if (parent.type !== 'CallExpression' || key !== 'callee') isSeen = false;
			else if (parent.arguments.slice(0, place + 1).some((a) => a.type === 'SpreadElement'))
				isSeen = false;
			else if (isRest) out.push(...parent.arguments.slice(place));
			else out.push(parent.arguments[place] ?? null);
		});
	return isSeen && out.length ? out : null;
}

/** What a parameter without a type has, as every call of its function says. */
export function saidOptions(project: Project, program: B.Program, b: Binding): Said | null {
	const f = b.fn as B.Function | null | undefined;
	if (!f || !isFunction(f)) return null;
	const place = (f.params as B.Node[]).indexOf(b.node);
	const name = place < 0 ? null : nameOfFunction(program, f);
	const all = name === null ? null : given(project, name, place);
	if (!all) return null;
	const times = new Map<string, number>();
	const functions = new Set<string>();
	for (const a of all) {
		const o = a && plain(a);
		if (!o) continue;
		if (o.type !== 'ObjectExpression') return null;
		for (const p of o.properties) {
			const key = p.type === 'SpreadElement' ? null : keyName(p);
			if (key === null || (p.type === 'ObjectMethod' && p.kind !== 'method')) return null;
			const value = p.type === 'ObjectProperty' ? plain(p.value) : p;
			// (A function in a variable may be one that asks for its `this`.)
			if (isFunction(value)) {
				if (find(value, (n) => n.type === 'ThisExpression').length || usesThis(p)) return null;
				functions.add(key);
			}
			times.set(key, (times.get(key) ?? 0) + 1);
		}
	}
	const names = new Map([...times].map(([key, n]) => [key, n === all.length] as const));
	return { names, functions };
}
