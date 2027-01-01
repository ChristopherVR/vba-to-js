// Object types and interfaces whose literals have getters.
type Temp = { c: number; readonly f: number };
const temp = (c: number): Temp => ({
	c,
	get f() {
		return this.c * 1.8 + 32;
	},
});
const plain: Temp = { c: 1, f: 2 };
interface Named {
	name: string;
}
interface Sized extends Named {
	readonly size: number;
}
const sized = (name: string): Sized => ({
	name,
	get size() {
		return name.length;
	},
});
const show = (n: Named): string => n.name;
export function typed(): void {
	const t = temp(10);
	t.c = 20;
	console.log(t.f, plain.c + plain.f, [temp(0), plain].map((x) => x.f).join());
	const s = sized('abc');
	const other: Named = { name: 'zz' };
	console.log(show(s), show(other), s.size, JSON.stringify(s), JSON.stringify([other]));
	const { name, size } = s;
	console.log(name, size, 'size' in s, { ...other, name: 'q' }.name);
}
