// `return { ...check(false), not: check(true) }`: what `check` gives back is copied with its functions
// into another object, so it is a Dictionary that holds them and no object of a class.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { nameOf } from './name-index';
import { find, isFunction, keyName } from './rewrite';

const called = (e: B.Node): string | null => {
	const c = plain(e);
	if (c.type !== 'CallExpression') return null;
	const f = c.callee;
	return f.type === 'MemberExpression' ? nameOf(f.property, f.computed) : nameOf(f);
};

/** The functions, by their names, of which a literal spreads the result. */
function spreadFunctions(project: Project): ReadonlySet<string> {
	const out = new Set<string>();
	for (const { program } of project.files)
		for (const o of find(program, (n): n is B.ObjectExpression => n.type === 'ObjectExpression'))
			for (const p of o.properties) {
				const name = p.type === 'SpreadElement' ? called(p.argument) : null;
				if (name) out.add(name);
			}
	return out;
}

const known = new WeakMap<Project, ReadonlySet<string>>();

/** Whether a literal inside these nodes is the result of a function whose result is spread. */
export function isSpreadResult(project: Project, around: readonly B.Node[]): boolean {
	const names = known.get(project) ?? spreadFunctions(project);
	known.set(project, names);
	if (!names.size) return false;
	const f = [...around].reverse().find(isFunction);
	const at = f ? around.indexOf(f) : 0;
	const home = around[at - 1];
	const name =
		(f && 'id' in f && f.id ? nameOf(f.id as B.Node) : null) ??
		(f && /Method$/.test(f.type) ? keyName(f) : null) ??
		(home?.type === 'VariableDeclarator' ? nameOf(home.id) : null) ??
		(home?.type === 'ObjectProperty' ? keyName(home) : null);
	return !!name && names.has(name);
}
