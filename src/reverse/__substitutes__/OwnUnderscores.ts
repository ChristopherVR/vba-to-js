// Fields and variables called like a function with an underscore.
let load_ = 0;
let load_count = 5;
function load(): void {
	load_++;
	load_count++;
}
function show(): void {
	console.log(load_, load_count);
}
let step_size = 2;
export function step(): number {
	return step_size++;
}
class F {
	private name_ = 'x';
	private load_count = 5;
	load(): number {
		return ++this.load_count;
	}
	get n(): number {
		return this.load_count;
	}
	get name(): string {
		return this.name_;
	}
	set name(v: string) {
		this.name_ = v.trim();
	}
}
class G {
	private on_: Record<string, number[]> = {};
	on(k: string, n: number): number {
		(this.on_[k] ??= []).push(n);
		return this.on_[k]!.length;
	}
}
export function main(): void {
	load();
	load();
	show();
	step();
	console.log(step(), step_size);
	const f = new F();
	f.load();
	f.load();
	f.name = ' y ';
	console.log(f.n, f.name);
	const g = new G();
	g.on('a', 1);
	console.log(g.on('a', 2));
}
