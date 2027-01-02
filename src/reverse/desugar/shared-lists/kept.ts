// Changes that a function makes when nobody can say: one that an object or a list keeps, or that is
// given back. An array it has from outside is a copy of its own in VBA then, so when something else
// holds that array too, both need the object that shares it.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { annotationOf } from '../annotations';
import type { Project } from '../files';
import { find, isFunction, keyName } from '../rewrite';
import type { Binding, Use } from '../steps/bindings';
import type { Cell } from './cell';
import type { Places } from './places';

const COPIED =
	'The function that is called here changes a list, and VBA gives it a copy of this one, which TypeScript made itself: give the function the object that has the list';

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
	return withInner(kept, places);
}

/** With the local functions that kept ones call, `() => use(x)`: their variables are kept as well. */
function withInner(kept: Set<B.Node>, places: Places): Set<B.Node> {
	const work = [...kept];
	for (let f = work.pop(); f; f = work.pop())
		for (const c of find(f, isCall)) {
			const callee = plain(c.callee);
			const b = callee.type === 'Identifier' ? places.binding(callee) : null;
			if (!b || b.fn === null) continue;
			const d = b.node.type === 'VariableDeclarator' ? b.node.init && plain(b.node.init) : b.node;
			if (!d || !isFunction(d) || kept.has(d)) continue;
			kept.add(d);
			work.push(d);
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

/** Whether nothing says the type of a parameter: VBA gets the value of it then, not the variable. */
function isUntyped({ node }: Binding): boolean {
	const p = node.type === 'TSParameterProperty' ? node.parameter : node;
	return !annotationOf(p.type === 'AssignmentPattern' ? p.left : p);
}

/** The arrays that a function value changes, which it is given: `(log) => log.push('x')`. */
function changedByCallbacks(
	project: Project,
	places: Places,
	/** Gets those that come by value. */
	byValue: Set<Cell>,
): Set<Cell> {
	const kept = new Set(project.files.flatMap((f) => [...keptFunctions(f.program, places)]));
	const out = new Set<Cell>();
	for (const { array, cell } of places.changes.values()) {
		const at = plain(array);
		const own = at.type === 'Identifier' ? places.binding(at) : null;
		if (own?.kind !== 'parameter' || !own.fn || !kept.has(own.fn)) continue;
		out.add(cell.root);
		if (isUntyped(own)) byValue.add(cell.root);
	}
	return out;
}

/** Whether a use puts a variable into an object or gives it to a call. */
const isHandedOn = ({ id, parent: p }: Use): boolean =>
	(p.type === 'ObjectProperty' && p.value === id) ||
	(p.type === 'AssignmentExpression' && p.right === id && p.left.type === 'MemberExpression') ||
	((p.type === 'NewExpression' || p.type === 'CallExpression') && p.arguments.includes(id));

/**
 * The arrays in what a kept function is given that it changes: `(ctx) => ctx.out.push('x')`, where a
 * variable of the caller has the list as well.
 */
function changedInside(places: Places, kept: ReadonlySet<B.Node>): Set<Cell> {
	const out = new Set<Cell>();
	for (const { array, cell } of places.changes.values()) {
		const at = plain(array);
		if (at.type !== 'MemberExpression' || at.object.type !== 'Identifier') continue;
		const own = places.binding(at.object);
		if (own?.kind !== 'parameter' || !own.fn || !kept.has(own.fn)) continue;
		const isHeld = [...cell.root.holders].some(
			(h) => typeof h !== 'string' && h.fn !== own.fn && h.uses.some(isHandedOn),
		);
		if (isHeld) out.add(cell.root);
	}
	return out;
}

/** A call, or `new Job(log)`. */
const isMaking = (n: B.Node): n is B.CallExpression | B.NewExpression =>
	n.type === 'CallExpression' || n.type === 'NewExpression';

const isCall = (n: B.Node): n is B.CallExpression | B.OptionalCallExpression =>
	n.type === 'CallExpression' || n.type === 'OptionalCallExpression';

/**
 * The arrays in fields that a kept function changes through a method: `() => log.say('x')`, where
 * `say` adds to `this.lines`, which is the list that somebody gave to the constructor.
 */
function changedByMethods(project: Project, places: Places, kept: ReadonlySet<B.Node>): Set<Cell> {
	const byName = new Map<string, B.Node[]>();
	for (const { program } of project.files)
		for (const m of find(program, isFunction)) {
			const name = /Method$/.test(m.type)
				? keyName(m)
				: m.type === 'FunctionDeclaration'
					? (m.id?.name ?? null)
					: null;
			if (name) byName.set(name, [...(byName.get(name) ?? []), m]);
		}
	const reached = new Set<B.Node>();
	const work = [...kept];
	for (let f = work.pop(); f; f = work.pop())
		for (const c of find(f, isCall)) {
			const callee = plain(c.callee);
			const name =
				callee.type === 'Identifier'
					? callee.name
					: /^(?:Optional)?MemberExpression$/.test(callee.type)
						? keyName({
								...callee,
								key: (callee as B.MemberExpression).property,
							} as unknown as B.Node)
						: null;
			for (const m of byName.get(name ?? '') ?? [])
				if (!reached.has(m)) {
					reached.add(m);
					work.push(m);
				}
		}
	const out = new Set<Cell>();
	for (const m of new Set([...reached, ...kept]))
		for (const n of find(m, (x): x is B.Node => places.changes.has(x))) {
			const change = places.changes.get(n);
			const at = change && plain(change.array);
			if (!change || at?.type !== 'MemberExpression') continue;
			// (`r.list.push(x)` in a method of the object that `r` is.)
			const on = at.object.type === 'Identifier' ? places.binding(at.object) : null;
			const isOuter = !!on && on.fn !== null && on.fn !== m && kept.has(m);
			if (!isOuter && !(at.object.type === 'ThisExpression' && reached.has(m))) continue;
			const { root } = change.cell;
			// A variable has to hold it too: fields of one name are one holder.
			if ([...root.holders].some((h) => typeof h !== 'string')) out.add(root);
		}
	return out;
}

/** The arrays that a kept function changes and that something else has too. */
export function changedLater(project: Project, places: Places): Set<Cell> {
	const out = new Set<Cell>();
	const byValue = new Set<Cell>();
	const handed = changedByCallbacks(project, places, byValue);
	const all = new Set(project.files.flatMap((f) => [...keptFunctions(f.program, places)]));
	for (const cell of changedByMethods(project, places, all)) out.add(cell);
	for (const cell of changedInside(places, all)) out.add(cell);
	const changed = new Set([...places.changes.values()].map(({ cell }) => cell.root));
	for (const file of project.files) {
		const { program } = file;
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
		for (const c of find(program, isMaking))
			for (const a of c.arguments) {
				const own = a.type === 'Identifier' ? places.binding(a) : null;
				if (handed.size) {
					const { root } = places.of(a);
					if (byValue.has(root) || (handed.has(root) && isCopied(a, own))) out.add(root);
					// (`JSON.parse(text)` makes plain arrays, whatever is in the text.)
					if (byValue.has(root) && root.isPlain && /^(?:Identifier|MemberExpression)$/.test(a.type))
						project.note(file, a, COPIED);
				}
				if (!own || !isKept(own)) continue;
				const { root } = places.of(a);
				if (changed.has(root) && [...root.holders].some((h) => h !== own)) out.add(root);
			}
	}
	return out;
}
