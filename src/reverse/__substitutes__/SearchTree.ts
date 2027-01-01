// A binary search tree whose nodes have optional children.
class TreeNode<K, V> {
	left?: TreeNode<K, V> | undefined;
	right?: TreeNode<K, V> | undefined;
	parent: TreeNode<K, V> | null = null;
	constructor(
		public key: K,
		public value: V,
	) {}
}
class Tree<K, V> {
	private root?: TreeNode<K, V> | undefined;
	size = 0;
	constructor(private readonly cmp: (a: K, b: K) => number) {}
	set(key: K, value: V): this {
		let at = this.root;
		let last: TreeNode<K, V> | undefined;
		while (at) {
			last = at;
			const c = this.cmp(key, at.key);
			if (c === 0) {
				at.value = value;
				return this;
			}
			at = c < 0 ? at.left : at.right;
		}
		const n = new TreeNode(key, value);
		n.parent = last ?? null;
		if (!last) this.root = n;
		else if (this.cmp(key, last.key) < 0) last.left = n;
		else last.right = n;
		this.size++;
		return this;
	}
	private find(key: K): TreeNode<K, V> | undefined {
		let at = this.root;
		while (at) {
			const c = this.cmp(key, at.key);
			if (!c) break;
			at = c < 0 ? at.left : at.right;
		}
		return at;
	}
	get(key: K): V | undefined {
		return this.find(key)?.value;
	}
	private min(n: TreeNode<K, V>): TreeNode<K, V> {
		while (n.left) n = n.left;
		return n;
	}
	private swap(a: TreeNode<K, V>, b: TreeNode<K, V> | undefined): void {
		if (!a.parent) this.root = b;
		else if (a.parent.left === a) a.parent.left = b;
		else a.parent.right = b;
		if (b) b.parent = a.parent;
	}
	delete(key: K): boolean {
		const n = this.find(key);
		if (!n) return false;
		if (n.left && n.right) {
			const m = this.min(n.right);
			n.key = m.key;
			n.value = m.value;
			this.swap(m, m.right);
		} else this.swap(n, n.left ?? n.right);
		this.size--;
		return true;
	}
	depth(n: TreeNode<K, V> | undefined = this.root): number {
		return n ? 1 + Math.max(this.depth(n.left), n.right ? this.depth(n.right) : 0) : 0;
	}
	*[Symbol.iterator](): Generator<[K, V]> {
		const walk = function* (n?: TreeNode<K, V>): Generator<[K, V]> {
			if (!n) return;
			yield* walk(n.left);
			yield [n.key, n.value];
			yield* walk(n.right);
		};
		yield* walk(this.root);
	}
	path(key: K): K[] {
		const out: K[] = [];
		for (let n: TreeNode<K, V> | null | undefined = this.find(key); n; n = n.parent)
			out.unshift(n.key);
		return out;
	}
}
export function main(): void {
	const t = new Tree<number, string>((a, b) => a - b);
	for (const k of [50, 30, 70, 20, 40, 60, 80, 35]) t.set(k, 'v' + k);
	console.log(t.size, [...t].map(([k]) => k).join(), t.get(40), t.get(41));
	console.log(t.path(35), t.path(1));
	console.log(
		t.delete(30),
		t.delete(50),
		t.delete(99),
		t.size,
		[...t].map(([k, v]) => k + v).join(),
	);
	console.log(
		t.path(20),
		t.set(60, 'new').get(60),
		new Tree<string, number>((a, b) => a.localeCompare(b)).get('x'),
	);
}
