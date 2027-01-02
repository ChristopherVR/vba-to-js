const { register } = require('./registry');

class Circle {
	constructor(r) {
		this.kind = 'circle';
		this.r = r;
	}
	area() {
		return Math.PI * this.r ** 2;
	}
}

class Rect {
	constructor(w, h = w, label = 'plain') {
		this.w = w;
		this.h = h;
		this.label = label;
	}
	get kind() {
		return this.w === this.h ? 'square' : 'rect';
	}
	area() {
		return this.w * this.h;
	}
}

class Tile extends Rect {
	constructor(...args) {
		super(...args);
		this.isTile = true;
	}
}

register('circle', (...args) => new Circle(...args));
register('rect', (...args) => new Rect(...args));
register('tile', (...args) => new Tile(...args));
