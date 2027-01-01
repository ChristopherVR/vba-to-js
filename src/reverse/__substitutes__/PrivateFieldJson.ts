// Private fields are keys too, in for ... in and in JSON.
class P {
	x = 1;
	y = 'two';
	protected z = true;
	m() {
		return this.x;
	}
}
export function main(): void {
	const p = new P();
	console.log(Object.keys(p).join(), Object.entries(p).length, 'x' in p, JSON.stringify(p));
	const q = { ...p, x: 5 };
	console.log(q.x, q.y, Object.values(new P()).join('|'));
	for (const k in p) console.log(k);
}
