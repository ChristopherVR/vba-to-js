// Changes that a function makes when nobody can say: one that an object or a list keeps, or that is
// given back. An array it has from outside is a copy of its own in VBA then, so when something else
// holds that array too, both need the object that shares it.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import type { Project } from '../files';
import { find, isFunction } from '../rewrite';
import type { Binding } from '../steps/bindings';
import type { Cell } from './cell';
import type { Places } from './places';

/** Methods that run the function they are given before they give anything back. */
const RUNS =
	/^(?:map|flatMap|filter|find|findLast|findIndex|findLastIndex|some|every|forEach|reduce|reduceRight|sort|toSorted|from)$/;

/** The functions that outlive the statement they are written in. */
function keptFunctions(program: B.Program, places: Places): Set<B.Node> {
	const kept = new Set<B.Node>(
		find(program, isFunction).filter(
			(f) => !/^(?:Class|Function)(?:Private)?(?:Method|Declaration)$/.test(f.type),
		),
	);
	for (const c of find(program, (n): n is B.CallExpression => n.type === 'CallExpression')) {
		const callee = plain(c.callee);
		kept.delete(callee);
		if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier')
			if (RUNS.test(callee.property.name)) for (const a of c.arguments) kept.delete(plain(a));
	}
	// `const add = (n) => ...`, which is only called.
	const names = find(
		program,
		(n): n is B.VariableDeclarator | B.FunctionDeclaration =>
			n.type === 'VariableDeclarator' || n.type === 'FunctionDeclaration',
	);
	for (const d of names) {
		const f = d.type === 'VariableDeclarator' ? d.init && plain(d.init) : d;
		if (!f || !isFunction(f) || !d.id) continue;
		const uses = places.binding(d.id)?.uses ?? [];
		const isCalled = uses.every(
			(u) => u.parent.type === 'CallExpression' && plain(u.parent.callee) === u.id,
		);
		if (isCalled) kept.delete(f);
		else if (d.type === 'FunctionDeclaration') kept.add(f);
	}
	return kept;
}

/** Whether a function goes on later: an object keeps its variables between the parts. */
const isSplit = (f: B.Node): boolean =>
	isFunction(f) &&
	!!f.async &&
	find(
		f.body,
		(n): n is B.AwaitExpression => n.type === 'AwaitExpression',
		(n) => !isFunction(n),
	).length > 0;

/** Whether a name is for a part of a parameter: `({ out }) => { out.push(1); }`. */
function isTakenOut({ kind, node }: Binding): boolean {
	const p = node.type === 'AssignmentPattern' ? node.left : node;
	return kind === 'parameter' && /^(?:Object|Array)Pattern$/.test(p.type);
}

/** Whether VBA hands over a copy: of a field, an item, or a variable that closures share. */
function isCopied(a: B.Node, own: Binding | null | undefined): boolean {
	if (!own) return /^(?:Optional)?MemberExpression$/.test(plain(a).type);
	return own.fn !== null && own.uses.some((u) => u.fns[0] !== own.fn);
}

/** The arrays that a function value changes, which it is given: `(log) => log.push('x')`. */
function changedByCallbacks(project: Project, places: Places): Set<Cell> {
	const kept = new Set(project.files.flatMap((f) => [...keptFunctions(f.program, places)]));
	const out = new Set<Cell>();
	for (const { array, cell } of places.changes.values()) {
		const at = plain(array);
		const own = at.type === 'Identifier' ? places.binding(at) : null;
		if (own?.kind === 'parameter' && own.fn && kept.has(own.fn)) out.add(cell.root);
	}
	return out;
}

/** The arrays that a kept function changes and that something else has too. */
export function changedLater(project: Project, places: Places): Set<Cell> {
	const out = new Set<Cell>();
	const handed = changedByCallbacks(project, places);
	const changed = new Set([...places.changes.values()].map(({ cell }) => cell.root));
	for (const { program } of project.files) {
		const kept = keptFunctions(program, places);
		const isKept = (b: Binding): boolean =>
			b.fn !== null &&
			(isSplit(b.fn) ||
				b.uses.some((u) => u.fns.slice(0, u.fns.indexOf(b.fn as B.Node)).some((f) => kept.has(f))));
		for (const f of new Set([...kept, ...find(program, (n): n is B.Function => isSplit(n))]))
			for (const n of find(f, (x): x is B.Node => places.changes.has(x))) {
				const change = places.changes.get(n);
				if (!change) continue;
				const { root } = change.cell;
				const at = plain(change.array);
				const own = at.type === 'Identifier' ? places.binding(at) : null;
				// (A field says too little: other objects have one of that name.)
				if (
					own &&
					(isKept(own) || (kept.has(f) && isTakenOut(own))) &&
					[...root.holders].some((h) => h !== own)
				)
					out.add(root);
			}
		// `hooks.forEach((h) => h(log))`: an object that keeps `log` hands over a copy of it, so what
		// changes the list there, through the name of a parameter, changes only that.
		for (const c of find(program, (n): n is B.CallExpression => n.type === 'CallExpression'))
			for (const a of c.arguments) {
				const own = a.type === 'Identifier' ? places.binding(a) : null;
				if (handed.size && isCopied(a, own)) {
					const { root } = places.of(a);
					if (handed.has(root)) out.add(root);
				}
				if (!own || !isKept(own)) continue;
				const { root } = places.of(a);
				if (changed.has(root) && [...root.holders].some((h) => h !== own)) out.add(root);
			}
	}
	return out;
}
