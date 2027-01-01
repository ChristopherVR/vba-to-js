// A parser whose loop header asks for the next operator.
// parser
class CE extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}
type Ex = { k: 'n'; v: number } | { k: 'o'; op: string; l: Ex; r: Ex };
export function parse(text: string): Ex {
	const tokens = text.match(/\d+|[-+*\/()]/g) ?? [];
	let i = 0;
	const take = (t: string) => tokens[i] === t && !!++i;
	const factor = (): Ex => {
		const t = tokens[i++];
		if (t === undefined) throw new CE('#REF');
		return { k: 'n', v: +t };
	};
	const chain =
		(next: () => Ex, ...ops: ('+' | '-' | '*' | '/')[]) =>
		(): Ex => {
			let left = next();
			for (let op; (op = ops.find(take));) left = { k: 'o', op, l: left, r: next() };
			return left;
		};
	const product = chain(factor, '*', '/');
	const sum: () => Ex = chain(product, '+', '-');
	return sum();
}
export function main(): void {
	console.log(JSON.stringify(parse('1')));
	console.log(JSON.stringify(parse('1+2*3-4')));
}
