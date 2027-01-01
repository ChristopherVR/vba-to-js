export abstract class Node {
	abstract accept<R>(v: Visitor<R>): R;
}
export class Num extends Node {
	constructor(readonly value: number) {
		super();
	}
	accept<R>(v: Visitor<R>): R {
		return v.num(this);
	}
}
export class Var extends Node {
	constructor(readonly name: string) {
		super();
	}
	accept<R>(v: Visitor<R>): R {
		return v.variable(this);
	}
}
export class Bin extends Node {
	constructor(
		readonly op: Op,
		readonly left: Node,
		readonly right: Node,
	) {
		super();
	}
	accept<R>(v: Visitor<R>): R {
		return v.bin(this);
	}
}
export type Op = '+' | '-' | '*' | '/' | '^';
export interface Visitor<R> {
	num(n: Num): R;
	variable(n: Var): R;
	bin(n: Bin): R;
}
export const PRECEDENCE: Record<Op, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 };
export const num = (n: number) => new Num(n),
	v = (s: string) => new Var(s);
