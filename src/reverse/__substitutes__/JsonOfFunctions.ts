// JSON.stringify leaves functions and undefined out.
export function main(): void {
	const n = 3;
	const o = {
		a: 1,
		f: () => n,
		g() {
			return 2;
		},
		u: undefined,
		d: [() => 1, undefined, null],
	};
	console.log(JSON.stringify(o), o.f() + o.g());
	console.log(JSON.stringify({ nan: NaN, e: 1e21, sm: 1e-7 }));
}
