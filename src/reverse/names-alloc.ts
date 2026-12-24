// Names the reverse translator makes up (a temporary for `a ?? b`, a loop counter for
// `xs.map(...)`, the class a closure becomes) must never take a name the TypeScript uses. A
// `NameAllocator` knows every name already taken, in VBA's case-insensitive sense, and hands
// out `base`, `base2`, `base3`, ... skipping those and VBA's keywords.
import { isVbaKeyword } from '../bridge/vba-names';
import { withoutMarks } from './own-names';

/** At most this many nodes are visited when collecting names. */
const BUDGET = 2_000_000;

/** Every identifier and name-like key in a subtree (names, labels, member and property keys). */
export function identifiersIn(node: unknown, into: Set<string> = new Set()): Set<string> {
	const stack: unknown[] = [node];
	let budget = BUDGET;
	while (stack.length > 0 && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			for (const x of n) stack.push(x);
			continue;
		}
		const o = n as Record<string, unknown>;
		if (o.type === 'Identifier' && typeof o.name === 'string') into.add(o.name.toLowerCase());
		for (const [k, v] of Object.entries(o)) {
			if (k === 'loc' || k === 'leadingComments' || k === 'trailingComments') continue;
			if (k === 'innerComments' || k === 'extra') continue;
			if (v && typeof v === 'object') stack.push(v);
		}
	}
	return into;
}

export class NameAllocator {
	private readonly used = new Set<string>();
	private readonly next = new Map<string, number>();

	constructor(
		seed: Iterable<string> = [],
		private readonly parent: NameAllocator | null = null,
	) {
		for (const s of seed) this.used.add(s.toLowerCase());
	}

	/** Whether a name is taken here or by the enclosing allocator. */
	has(name: string): boolean {
		const key = name.toLowerCase();
		return this.used.has(key) || (this.parent?.has(key) ?? false);
	}

	/** Remembers the names taken; the function given back forgets those taken since. */
	mark(): () => void {
		const used = [...this.used];
		const next = [...this.next];
		return () => {
			this.used.clear();
			for (const name of used) this.used.add(name);
			this.next.clear();
			for (const [base, n] of next) this.next.set(base, n);
		};
	}

	/** Marks a name as taken. */
	reserve(name: string): void {
		this.used.add(name.toLowerCase());
	}

	/** A name that starts with `base` (a VBA identifier) and is not taken; it is taken from now on. */
	fresh(base: string): string {
		// A bracketed or otherwise invalid base keeps its letters (`[Step]` is `Step2`).
		const letters = base.replace(/[^A-Za-z0-9_]/g, '');
		const stem = /^[A-Za-z]/.test(letters) ? letters.slice(0, 240) : 'tmp';
		const key = stem.toLowerCase();
		for (let n = this.next.get(key) ?? 1; ; n++) {
			const candidate = n === 1 ? stem : `${stem}${n}`;
			if (candidate.length > 255) return this.fresh('tmp');
			if (this.has(candidate) || isVbaKeyword(candidate)) continue;
			// (`joinMARK2` ends up as `join2`.)
			if (n > 1 && this.has(withoutMarks(candidate))) continue;
			this.next.set(key, n + 1);
			this.reserve(candidate);
			return candidate;
		}
	}
}
