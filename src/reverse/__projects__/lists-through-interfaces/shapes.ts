abstract class Shape {
	tags: string[] = [];
	abstract mark(): void;
}
class Sq extends Shape {
	mark() {
		this.tags.push('sq');
	}
}
class Ci extends Shape {
	mark() {
		this.tags.push('ci');
	}
}
class Big extends Sq {
	constructor(readonly parts: Shape[]) {
		super();
	}
	override mark() {
		super.mark();
		for (const p of this.parts) p.mark();
	}
}
export function shapes(): void {
	const parts: Shape[] = [new Sq(), new Ci()];
	const shapes: Shape[] = [...parts, new Big(parts)];
	const mine = shapes[0]!.tags;
	for (const s of shapes) s.mark();
	console.log(
		mine,
		shapes.map((s) => s.tags.join('+')),
	);
}
