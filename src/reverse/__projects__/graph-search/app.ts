import { Graph, type Edge } from './graph';
import { Heap } from './queue';
const roads: Edge[] = [
	['a', 'b', 7],
	['a', 'c', 9],
	['a', 'f', 14],
	['b', 'c', 10],
	['b', 'd', 15],
	['c', 'd', 11],
	['c', 'f', 2],
	['d', 'e', 6],
	['e', 'f', 9],
	['x', 'y', 1],
];
export function main(): void {
	const g = new Graph(roads);
	const p = g.path('a', 'e');
	console.log(
		g.nodes.join(''),
		p?.cost,
		p?.via.join('>'),
		g.path('a', 'x')?.cost ?? 'none',
		g.path('a', 'a'),
	);
	console.log(
		new Graph(
			[
				['shirt', 'tie', 0],
				['tie', 'jacket', 0],
				['pants', 'shoes', 0],
				['pants', 'belt', 0],
				['belt', 'jacket', 0],
			],
			{ directed: true },
		).order(),
	);
	try {
		new Graph(
			[
				['a', 'b', 1],
				['b', 'c', 1],
				['c', 'b', 1],
			],
			{ directed: true },
		).order();
	} catch (e) {
		console.log((e as Error).message);
	}
	const words = new Heap<string>(
		(a, b) => a.length - b.length || (a < b ? -1 : 1),
		'the quick brown fox jumps over the lazy dog'.split(' '),
	);
	console.log(words.size, [...words.drain()].join(' '), words.size, words.pop());
	const big = new Heap<number>((a, b) => b - a);
	[5, 3, 8, 1, 9, 2].forEach((n) => big.push(n));
	console.log(big.pop(), big.pop(), big.size, [...big.drain()]);
}
