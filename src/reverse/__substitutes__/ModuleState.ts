// A class that uses the variables of its file.
const registry = new Map<string, number>();
const names: string[] = [];
class Reg {
	add(n: string, v: number): void {
		registry.set(n, v);
		names.push(n);
	}
	size(): number {
		return registry.size + names.length;
	}
}
export function main(): void {
	const r = new Reg();
	r.add('a', 1);
	console.log(r.size());
}
