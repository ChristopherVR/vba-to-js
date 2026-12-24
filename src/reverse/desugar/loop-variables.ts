// `for (x of xs)` with a variable declared before the loop. For Each leaves its variable empty when the
// loop has ended, where TypeScript keeps the last item: a loop whose variable something may still read
// is marked, and stores each item in it (substitutes/iteration.ts).
import type * as B from '@babel/types';
import { patternIds } from '../substitutes/capture';
import type { Project } from './files';
import { find, isFunction, type Made } from './rewrite';

type Walk = B.ForOfStatement | B.ForInStatement;

const isLoop = (n: B.Node): boolean => /^(?:For(?:In|Of)?|While|DoWhile)Statement$/.test(n.type);

const isWalk = (n: B.Node): n is Walk =>
	(n.type === 'ForOfStatement' || n.type === 'ForInStatement') && n.left.type === 'Identifier';

const isName = (n: B.Node): n is B.Identifier => n.type === 'Identifier';

const declares = (p: B.Node, name: string): boolean => patternIds(p).some((i) => i.name === name);

/** Marks the loops in `root`, a function or a module, that are not in a function inside it. */
function mark(root: B.Node): void {
	const inner: B.Node[] = [];
	const loops: B.Node[] = [];
	const own = (n: B.Node): boolean => {
		if (n === root || !isFunction(n)) return true;
		inner.push(n);
		return false;
	};
	find(root, isWalk, (n) => {
		if (isLoop(n)) loops.push(n);
		return own(n);
	});
	const walks = loops.filter(isWalk);
	if (!walks.length) return;
	const names = find(root, isName);
	for (const s of walks) {
		const { name } = s.left as B.Identifier;
		const inside = find(s, isName);
		const after = names.lastIndexOf(inside.at(-1) as B.Identifier);
		const again = loops.some((l) => l !== s && find(l, (n): n is Walk => n === s).length > 0);
		const closed = new Set(
			inner
				.filter((f) => !(f as B.Function).params.some((p) => declares(p, name)))
				.flatMap((f) => find(f, isName)),
		);
		// (Another loop with the variable gives it items of its own.)
		const given = new Set(
			walks
				.filter((w) => w !== s && (w.left as B.Identifier).name === name)
				.flatMap((w) => [w.left, ...find(w.body, isName)] as B.Node[]),
		);
		const isRead = (n: B.Identifier, i: number): boolean =>
			n.name === name && !given.has(n) && (i > after || closed.has(n));
		if (again || names.some(isRead)) (s as Made).keepsLast = true;
	}
}

export function loopVariables(project: Project): void {
	for (const { program } of project.files)
		for (const root of [program, ...find(program, isFunction)]) mark(root);
}
