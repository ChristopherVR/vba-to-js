import { isLeaf, Order, type Node, type Visitor } from './types';
export class Tree<T> implements Iterable<Node<T>> {
	private readonly byId = new Map<string, { node: Node<T>; parent: Node<T> | null }>();
	constructor(readonly root: Node<T>) {
		this.register(root, null);
	}
	private register(n: Node<T>, parent: Node<T> | null): void {
		if (this.byId.has(n.id)) throw new Error(`duplicate ${n.id}`);
		this.byId.set(n.id, { node: n, parent });
		n.children.forEach((c) => this.register(c, n));
	}
	*walk(order: Order = Order.Pre, from: Node<T> = this.root): Generator<Node<T>, number> {
		let n = 1;
		if (order === Order.Pre) yield from;
		for (const c of from.children) n += yield* this.walk(order, c);
		if (order === Order.Post) yield from;
		return n;
	}
	[Symbol.iterator](): Iterator<Node<T>> {
		return this.walk();
	}
	visit<R>(v: Visitor<T, R>, n: Node<T> = this.root, depth = 0): R | undefined {
		if (v.enter?.(n, depth) === false) return undefined;
		const rs = n.children
			.map((c) => this.visit(v, c, depth + 1))
			.filter((r): r is NonNullable<typeof r> => r != null) as R[];
		return v.leave?.(n, rs);
	}
	move(id: string, to: string, at = Infinity): void {
		const a = this.byId.get(id),
			b = this.byId.get(to);
		if (!a?.parent || !b) throw new RangeError(`cannot move ${id}`);
		for (let p: Node<T> | null = b.node; p; p = this.byId.get(p.id)!.parent)
			if (p === a.node) throw new RangeError(`${to} is inside ${id}`);
		a.parent.children.splice(a.parent.children.indexOf(a.node), 1);
		b.node.children.splice(Math.min(at, b.node.children.length), 0, a.node);
		a.parent = b.node;
	}
	path(id: string): string {
		const out: string[] = [];
		for (let e = this.byId.get(id); e; e = e.parent ? this.byId.get(e.parent.id) : undefined)
			out.unshift(e.node.id);
		return out.join('/');
	}
	get leaves(): string[] {
		return [...this].filter(isLeaf).map((n) => n.id);
	}
}
