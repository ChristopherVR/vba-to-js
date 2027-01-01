// Enum members with the names of what is around them.
enum Op {
	Push,
	Pop,
	Top,
	Count,
	Show,
}
enum Mode {
	Count = 7,
	Off = 8,
}
let top = 40;
function show(o: Op): string {
	return o === Op.Show ? 'is show' : Op[o];
}
class Stack {
	private items: number[] = [];
	count = 0;
	pop(): number {
		this.count--;
		return this.items.pop() ?? -1;
	}
	push(n: number): void {
		this.count++;
		this.items.push(n);
	}
	get top(): number {
		return this.items[this.items.length - 1] ?? -1;
	}
	run(op: Op, n = 0): number {
		switch (op) {
			case Op.Push:
				this.push(n);
				return n;
			case Op.Pop:
				return this.pop();
			case Op.Top:
				return this.top;
			case Op.Count:
				return this.count;
			default:
				return Mode.Count;
		}
	}
	named(name: Op): string {
		const list = [Op.Push, Op.Pop, Op.Top, Op.Count];
		return list.map((x) => (x === name ? '*' : '') + x).join();
	}
}
function local(mode: Mode): string {
	const count = 3;
	const off = mode === Mode.Off;
	return `${count} ${off} ${mode === Mode.Count} ${Op.Count}`;
}
export function main(): void {
	const s = new Stack();
	s.run(Op.Push, 5);
	s.run(Op.Push, 6);
	console.log(
		s.run(Op.Top),
		s.run(Op.Count),
		s.run(Op.Pop),
		s.run(Op.Count),
		s.run(Op.Show),
		s.named(Op.Pop),
	);
	console.log(top, show(Op.Show), show(Op.Top), local(Mode.Off), local(Mode.Count));
	top += Op.Top;
	console.log(top);
}
