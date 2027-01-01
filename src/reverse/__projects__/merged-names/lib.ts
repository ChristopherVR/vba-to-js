export class Box {
	constructor(public w: number) {}
}
export namespace Box {
	export interface Options {
		w: number;
	}
	export const unit = () => new Box(1);
	export const sides = 4;
	const secret = 2;
	export const make = ({ w }: Options) => new Box(w * secret);
}
export function greet(n: string) {
	greet.log.push(n);
	return greet.prefix + n;
}
export namespace greet {
	export const prefix = 'hi ';
	export const log: string[] = [];
}
export enum Color {
	Red,
	Green,
}
export namespace Color {
	export const parse = (s: string): Color => (s === 'red' ? Color.Red : Color.Green);
}
export function tick() {
	return ++tick.count;
}
tick.count = 0;
tick.reset = () => {
	tick.count = 0;
	return 'reset';
};
