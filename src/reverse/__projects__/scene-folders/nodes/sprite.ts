import { Node2 } from './index';
export class Sprite extends Node2 {
	constructor(
		name: string,
		public w: number,
		public h: number,
	) {
		super(name);
	}
	area(): number {
		return this.w * this.h;
	}
}
