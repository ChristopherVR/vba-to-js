import { Bin, num, PRECEDENCE, v, type Node, type Op } from './ast';
export class SyntaxProblem extends Error {
	constructor(
		readonly at: number,
		text: string,
	) {
		super(`${text} at ${at}`);
	}
}
export default function parse(text: string): Node {
	let i = 0;
	const skip = () => {
		while (text[i] === ' ') i++;
	};
	const isOp = (c: string | undefined): c is Op => c !== undefined && c in PRECEDENCE;
	function primary(): Node {
		skip();
		const start = i;
		if (text[i] === '(') {
			i++;
			const e = expression(0);
			skip();
			if (text[i++] !== ')') throw new SyntaxProblem(i - 1, 'expected )');
			return e;
		}
		while (/[\d.]/.test(text[i] ?? '')) i++;
		if (i > start) return num(Number(text.slice(start, i)));
		while (/[a-z]/i.test(text[i] ?? '')) i++;
		if (i > start) return v(text.slice(start, i));
		throw new SyntaxProblem(i, `unexpected ${text[i] ?? 'end'}`);
	}
	function expression(min: number): Node {
		let left = primary();
		for (;;) {
			skip();
			const op = text[i];
			if (!isOp(op) || PRECEDENCE[op] < min) return left;
			i++;
			left = new Bin(op, left, expression(PRECEDENCE[op] + (op === '^' ? 0 : 1)));
		}
	}
	const e = expression(0);
	skip();
	if (i < text.length) throw new SyntaxProblem(i, `unexpected ${text[i]}`);
	return e;
}
