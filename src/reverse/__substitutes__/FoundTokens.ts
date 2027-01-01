// The texts that match() finds, read past their end.
export function main(): void {
	const words = (s: string) => s.match(/[a-z]+/g) ?? [];
	const w = 'ab cd'.match(/[a-z]+/g) ?? [];
	const v = 'ab'.match(/\w/g)!;
	const z = 'ab'.match(/x/g);
	console.log(w[2] === 'x', w[1] === 'cd', v[5] === undefined, z === null, words('q')[3] === 'a');
	let i = 0;
	const t = () => w[i++];
	console.log(t(), t(), t() === undefined, w.length, v.length);
	const m = 'k=v'.match(/(\w)=(\w)?(z)?/);
	console.log(m?.[1], m?.[3] === undefined, m![2] === 'v');
	for (const x of 'a1b'.match(/[a-z]/g) ?? []) console.log(x);
}
