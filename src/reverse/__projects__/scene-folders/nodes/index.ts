export abstract class Node2 {
	parent?: Node2;
	constructor(readonly name: string) {}
	get path(): string {
		return (this.parent ? this.parent.path + '/' : '') + this.name;
	}
	abstract area(): number;
}
