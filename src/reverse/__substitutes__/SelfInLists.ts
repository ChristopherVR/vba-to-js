// An object that puts itself into lists, records and calls with any number of arguments.
const gather = (...xs: unknown[]): number => xs.length;
class TreeNode {
	all: TreeNode[] = [];
	constructor(
		public name: string,
		public up?: TreeNode,
	) {}
	path(): TreeNode[] {
		return this.up ? [...this.up.path(), this] : [this];
	}
	box() {
		return { owner: this, n: 1 };
	}
	join(): void {
		this.all.push(this);
		this.all.unshift(this, this);
		this.all.splice(0, 1, this);
	}
	count(): number {
		return gather(1, this) + this.many('x', this, this);
	}
	many(first: string, ...rest: TreeNode[]): number {
		return first.length + rest.length;
	}
	pairs(): number {
		return new Map([[this, 1]]).size + new Set([this]).size;
	}
	copy() {
		return Object.assign({}, { me: this });
	}
	first(x?: TreeNode): TreeNode[] {
		return [x ?? this, this.up || this];
	}
	visit(f: (n: TreeNode, text: string) => void): this {
		f(this, 'Me, Me');
		if (this.up) this.all.push(this);
		else this.all.push(this, this);
		return this;
	}
}
export function main(): void {
	const a = new TreeNode('a');
	const b = new TreeNode('b', a);
	console.log(b.path().map((x) => x.name));
	console.log(b.box().owner.name, b.count(), b.pairs(), b.copy().me.name);
	console.log(b.first().map((x) => x.name));
	b.join();
	console.log(b.all.length, b.all[2] === b);
	const seen: string[] = [];
	a.visit((n, text) => seen.push(n.name + text));
	b.visit((n) => seen.push(n.name));
	console.log(seen, a.all.length, b.all.length);
}
