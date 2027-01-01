import { Node2 } from '.';
export class Group extends Node2 {
	readonly kids: Node2[] = [];
	add<T extends Node2>(n: T): T {
		n.parent = this;
		this.kids.push(n);
		return n;
	}
	area(): number {
		return this.kids.reduce((s, k) => s + k.area(), 0);
	}
	*all(): Generator<Node2> {
		for (const k of this.kids) {
			yield k;
			if (k instanceof Group) yield* k.all();
		}
	}
}
