import { Bin, num, Num, PRECEDENCE, Var, type Node, type Visitor } from './ast';
export class Evaluate implements Visitor<number> {
	constructor(private readonly env: Readonly<Record<string, number>> = {}) {}
	num(n: Num) {
		return n.value;
	}
	variable(n: Var) {
		const x = this.env[n.name];
		if (x === undefined) throw new ReferenceError(n.name);
		return x;
	}
	bin(n: Bin): number {
		const a = n.left.accept(this),
			b = n.right.accept(this);
		return {
			'+': () => a + b,
			'-': () => a - b,
			'*': () => a * b,
			'/': () => a / b,
			'^': () => a ** b,
		}[n.op]();
	}
}
export class Print implements Visitor<string> {
	num(n: Num) {
		return String(n.value);
	}
	variable(n: Var) {
		return n.name;
	}
	bin(n: Bin) {
		const side = (c: Node, right: boolean) => {
			const s = c.accept<string>(this);
			const low =
				c instanceof Bin &&
				(PRECEDENCE[c.op] < PRECEDENCE[n.op] ||
					(right && PRECEDENCE[c.op] === PRECEDENCE[n.op] && n.op !== '^'));
			return low ? `(${s})` : s;
		};
		return `${side(n.left, false)} ${n.op} ${side(n.right, true)}`;
	}
}
const is = (n: Node, value: number): boolean => n instanceof Num && n.value === value;
export const simplify = (n: Node): Node => {
	if (!(n instanceof Bin)) return n;
	const l = simplify(n.left),
		r = simplify(n.right);
	if (l instanceof Num && r instanceof Num && n.op !== '/')
		return num(new Bin(n.op, l, r).accept(new Evaluate()));
	switch (n.op) {
		case '+':
			if (is(l, 0)) return r;
			if (is(r, 0)) return l;
			break;
		case '*':
			if (is(l, 0) || is(r, 0)) return num(0);
			if (is(l, 1)) return r;
			if (is(r, 1)) return l;
			break;
		case '^':
			if (is(r, 1)) return l;
			if (is(r, 0)) return num(1);
	}
	return new Bin(n.op, l, r);
};
export const derive = (n: Node, by: string): Node => {
	if (n instanceof Num) return num(0);
	if (n instanceof Var) return num(n.name === by ? 1 : 0);
	const { op, left: l, right: r } = n as Bin;
	const dl = derive(l, by),
		dr = derive(r, by);
	switch (op) {
		case '+':
		case '-':
			return new Bin(op, dl, dr);
		case '*':
			return new Bin('+', new Bin('*', dl, r), new Bin('*', l, dr));
		case '/':
			return new Bin(
				'/',
				new Bin('-', new Bin('*', dl, r), new Bin('*', l, dr)),
				new Bin('^', r, num(2)),
			);
		case '^':
			if (!(r instanceof Num)) throw new Error('power');
			return new Bin('*', new Bin('*', r, new Bin('^', l, num(r.value - 1))), dl);
	}
};
