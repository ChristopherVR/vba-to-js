// `var self = this;`, for functions that have a `this` of their own: where such a function never uses
// it, it is an arrow function that says `this`, which every later pass knows.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { find, isFunction, rewrite } from './rewrite';
import { Bindings } from './steps/bindings';

const OWN = /^(?:this|arguments)$/;

/** Whether a function can be an arrow function: nothing in it asks for its own `this`. */
function canBeArrow(f: B.Node): boolean {
	if (f.type === 'ArrowFunctionExpression') return true;
	if (f.type !== 'FunctionExpression' || f.generator || f.id) return false;
	return !find(
		f,
		(n): n is B.Node =>
			n.type === 'ThisExpression' ||
			n.type === 'MetaProperty' ||
			(n.type === 'Identifier' && OWN.test(n.name)),
		(n) => n === f || !isFunction(n) || n.type === 'ArrowFunctionExpression',
	).length;
}

export function selfNames(project: Project): void {
	for (const { program } of project.files) {
		const selves = find(
			program,
			(n): n is B.VariableDeclarator =>
				n.type === 'VariableDeclarator' &&
				n.id.type === 'Identifier' &&
				!!n.init &&
				plain(n.init).type === 'ThisExpression',
		);
		if (!selves.length) continue;
		const bindings = new Bindings(program);
		const uses = new Set<B.Node>();
		const arrows = new Set<B.Node>();
		const gone = new Set<B.Node>();
		for (const v of selves) {
			const b = bindings.of(v.id);
			if (!b?.fn || b.uses.some((u) => u.write)) continue;
			const ways = b.uses.map((u) => u.fns.slice(0, u.fns.indexOf(b.fn as B.Node)));
			if (!ways.every((fns) => fns.every(canBeArrow))) continue;
			gone.add(v);
			for (const u of b.uses) uses.add(u.id);
			for (const f of ways.flat()) arrows.add(f);
		}
		rewrite(program, (n) => {
			if (uses.has(n)) return { type: 'ThisExpression', loc: n.loc } as B.ThisExpression;
			if (arrows.has(n) && n.type === 'FunctionExpression')
				Object.assign(n, { type: 'ArrowFunctionExpression', expression: false });
			if (n.type === 'VariableDeclaration' && n.declarations.some((v) => gone.has(v))) {
				n.declarations = n.declarations.filter((v) => !gone.has(v));
				if (!n.declarations.length) return { type: 'EmptyStatement' } as B.EmptyStatement;
			}
			return undefined;
		});
	}
}
