// Lists printed beside the calls that change them.
class B {
	list: number[] = [1];
	add(n: number) {
		this.list.push(n);
		return this;
	}
	fresh() {
		this.list = this.list.map((x) => x * 2);
		return this;
	}
	set(i: number, v: number) {
		this.list[i] = v;
		return v;
	}
}
const all: number[] = [7];
const more = () => {
	all.push(8);
	return all.length;
};
export function main(): void {
	const b = new B();
	console.log(b.list, b.add(2).list);
	console.log(b.list, b.fresh().list, b.list);
	console.log(b.list, b.set(0, 9), b.list.length, b.add(3).list.length, b.list.length);
	console.log(all, more(), all, more());
	const loc = [1];
	const f = () => loc.push(2);
	console.log(loc, f(), loc);
	let r = [1];
	const g = () => {
		r = [5];
		return 1;
	};
	console.log(r, g(), r);
	console.log(`${b.list} ${b.add(4).list}`);
}
