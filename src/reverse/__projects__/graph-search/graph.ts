import { Heap } from './queue';
export type Edge = readonly [from: string, to: string, cost: number];
export class Graph {
	private readonly next = new Map<string, Map<string, number>>();
	constructor(edges: readonly Edge[], { directed = false } = {}) {
		for (const [a, b, c] of edges) {
			this.link(a, b, c);
			if (!directed) this.link(b, a, c);
		}
	}
	private link(a: string, b: string, c: number) {
		if (!this.next.has(a)) this.next.set(a, new Map());
		this.next.get(a)!.set(b, c);
		if (!this.next.has(b)) this.next.set(b, new Map());
	}
	get nodes() {
		return [...this.next.keys()].sort();
	}
	path(from: string, to: string): { cost: number; via: string[] } | null {
		const best = new Map<string, number>([[from, 0]]),
			came = new Map<string, string>(),
			seen = new Set<string>();
		const q = new Heap<[number, string]>(
			([a, x], [b, y]) => a - b || x.localeCompare(y),
			[[0, from]],
		);
		for (const [d, n] of q.drain()) {
			if (seen.has(n)) continue;
			if (n === to) {
				const via = [n];
				for (let at = came.get(n); at; at = came.get(at)) via.unshift(at);
				return { cost: d, via };
			}
			seen.add(n);
			this.next.get(n)?.forEach((c, m) => {
				const t = d + c;
				if (t < (best.get(m) ?? Infinity)) {
					best.set(m, t);
					came.set(m, n);
					q.push([t, m]);
				}
			});
		}
		return null;
	}
	order(): string[] {
		const degree: Record<string, number> = Object.fromEntries(this.nodes.map((n) => [n, 0]));
		for (const m of this.next.values()) for (const k of m.keys()) degree[k]!++;
		const out: string[] = [];
		const ready = this.nodes.filter((n) => !degree[n]);
		while (ready.length) {
			const n = ready.shift()!;
			out.push(n);
			for (const k of this.next.get(n)!.keys()) if (--degree[k]! === 0) ready.push(k);
		}
		if (out.length < this.next.size)
			throw new Error(`cycle near ${this.nodes.filter((n) => !out.includes(n))}`);
		return out;
	}
}
