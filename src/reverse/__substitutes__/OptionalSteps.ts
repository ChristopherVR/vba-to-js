// Generators and async functions whose parameters may be left out or undefined.
interface Link {
	v: number;
	next?: Link | undefined;
}
class Tree {
	l?: Tree;
	r?: Tree;
	constructor(readonly v: number) {}
}

function* chain(n?: Link): Generator<number> {
	while (n) {
		yield n.v;
		n = n.next;
	}
}

function* walk(n: Tree | undefined): Generator<number> {
	if (!n) return;
	yield* walk(n.l);
	yield n.v;
	yield* walk(n.r);
}

function* parts(
	m: Map<string, number> | undefined,
	d: Date | undefined,
	xs: number[] | undefined,
): Generator<string> {
	if (m) yield* m.keys();
	yield d ? 'date' : 'none';
	if (xs !== undefined) for (const x of xs) yield String(x);
}

async function named(q: Tree | null, other?: Tree): Promise<string> {
	await null;
	const use = q ?? other;
	await null;
	return use ? `t${use.v}` : 'none';
}

export async function main(): Promise<void> {
	console.log([...chain({ v: 1, next: { v: 2 } })].join(), [...chain()].length);
	const t = new Tree(2);
	t.l = new Tree(1);
	t.r = new Tree(3);
	t.r.r = new Tree(4);
	console.log([...walk(t)].join(), [...walk(undefined)].length);
	console.log([...parts(new Map([['a', 1]]), undefined, [5])].join());
	console.log([...parts(undefined, new Date(0), undefined)].join());
	console.log(await named(t), await named(null, new Tree(9)), await named(null));
}
