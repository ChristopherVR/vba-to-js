// A visitor that asks for records, which the shapes fit without saying so.
export interface Visitor<R> {
	circle(c: { readonly r: number }): R;
	rect(r: { readonly w: number; readonly h: number }): R;
}

export abstract class Shape {
	static made = 0;
	readonly id = ++Shape.made;
	abstract accept<R>(v: Visitor<R>): R;
}

export class Circle extends Shape {
	constructor(readonly r: number) {
		super();
	}
	accept<R>(v: Visitor<R>): R {
		return v.circle(this);
	}
}

export class Rect extends Shape {
	constructor(
		readonly w: number,
		readonly h = w,
	) {
		super();
	}
	accept<R>(v: Visitor<R>): R {
		return v.rect(this);
	}
}

type Spec = ['circle', number] | ['rect', number, number?];

export const build = (spec: Spec): Shape =>
	spec[0] === 'circle' ? new Circle(spec[1]) : new Rect(spec[1], spec[2]);
