// Follows the arrays of one function through its statements (and through what it calls) and finds
// the changes that TypeScript shows through another name while VBA, which copied the array, does
// not: `const xs = o.list; xs.push(1); print(o.list)`. Such a change needs `o.list = xs` after it.
import type * as B from '@babel/types';
import type { Binding } from '../desugar/steps/bindings';
import { ROOT, pathOf, type Change, type Frame } from './events';
import { NOTHING, type Value } from './heap';
import { StatementFlow } from './statements';

/** What one function does to the arrays that it shares. */
export class Flow extends StatementFlow {
	/** Follows the function; the changes that something still has to see are in `changes`. */
	run(): Change[] {
		const { root } = this;
		const self = { node: ROOT, step: 'k:this' };
		this.frames.push({ fn: root, returns: [], self, at: '' });
		if (root.type === 'Program') this.list(root.body);
		else {
			for (const p of root.params) this.declare(p, null);
			this.body(root);
		}
		const { returns } = this.frames[0] as Frame;
		if (!this.dead) returns.push({ state: this.s, value: NOTHING });
		for (const { state, value } of returns) {
			this.s = state;
			this.deep(value);
			this.outlives();
			this.lasting();
		}
		return [...this.changes.values()].flat().filter((c) => c.needed.size > 0);
	}

	/** Reads what others can still see when the function has ended. */
	protected outlives(): void {
		const { root } = this;
		if (root.type === 'Program') return;
		for (const cell of [...this.s.cells.keys()]) {
			const b = this.model.bindingOf(cell);
			if (!b) continue;
			const own = b.fn === root;
			const shared = own && b.kind === 'parameter' && this.paths.isShared(b);
			if (own && !shared && !(this.model.isCaptured(b) && this.leaves(b.uses.map((u) => u.fns)))) {
				if (b.kind === 'parameter') this.deep(this.s.cells.get(cell) ?? NOTHING);
				continue;
			}
			this.readHolder({ node: null, step: cell });
			this.deep(this.s.cells.get(cell) ?? NOTHING);
		}
		for (const v of this.s.items.get(ROOT)?.values() ?? []) this.deep(v);
	}

	/** The places of module variables that have one array between them once the function has ended. */
	readonly lasts = new Set<string>();

	protected lasting(): void {
		const places = new Map<string, Set<string>>();
		const visit = (v: Value, path: string, depth: number): void => {
			for (const node of v) {
				const known = places.get(node) ?? new Set();
				if (known.has(path) || depth > 5) continue;
				places.set(node, known.add(path));
				for (const [step, held] of this.s.items.get(node) ?? []) {
					const at = pathOf(`${path}.${step}`);
					if (this.s.isTwice(node))
						for (const n of held) places.set(n, new Set([`${at}`, `${at} `]));
					visit(held, at, depth + 1);
				}
			}
		};
		for (const [cell, v] of this.s.cells)
			if (this.stays(this.model.bindingOf(cell))) visit(v, `${ROOT}.${cell}`, 0);
		visit(new Set([ROOT]), ROOT, 0);
		for (const [node, paths] of places)
			if (paths.size > 1 && this.isArray(node)) for (const p of paths) this.lasts.add(p.trim());
	}

	/** Whether a variable, or what is in it, is there when the function has ended. */
	protected stays(b: Binding | undefined): boolean {
		return !!b && (b.fn === null || b.kind === 'parameter' || this.model.isCaptured(b));
	}

	/** Whether the variable a place starts with is one that this function finds as another left it. */
	protected isFound(path: string): boolean {
		const b = this.model.bindingOf(path.split('.')[1] ?? '');
		if (!b || b.fn === this.root) return false;
		return b.fn === null || !this.paths.onlyCalled(this.root);
	}

	/** Changes of arrays that functions run before this one may have given another name. */
	changesTo(paths: ReadonlySet<string>): Change[] {
		if (this.root.type === 'Program') return [];
		return [...this.changes.values()]
			.flat()
			.filter(
				(c) =>
					c.direct && [...c.touched].some((n) => paths.has(pathOf(n)) && this.isFound(pathOf(n))),
			);
	}

	/** Whether a closure among the functions around the uses of a variable is more than called. */
	protected leaves(uses: readonly (readonly B.Node[])[]): boolean {
		return uses.some((fns) =>
			fns.some(
				(f) => f !== this.root && !this.model.types.isWalker(f) && !this.paths.onlyCalled(f),
			),
		);
	}
}
