// Unions of an object type with texts, null and lists of themselves.
interface N {
	tag: string;
	kids: (N | string)[];
}
type C = N | string | number | false | null | undefined | C[];
type D = N | string | null;
type E = N | undefined;
type F = string | number | F[];
type G = N | N[];
const a = (c: C): string =>
	Array.isArray(c)
		? `[${c.map(a).join()}]`
		: c === null
			? 'null'
			: c === undefined
				? 'undef'
				: c === false
					? 'false'
					: typeof c === 'object'
						? c.tag
						: String(c);
const d = (c: D) => (c === null ? 'null' : typeof c === 'string' ? c : c.tag);
const e = (c: E) => c?.tag ?? 'none';
const f = (c: F): string => (Array.isArray(c) ? c.map(f).join('|') : String(c));
const g = (c: G) => (Array.isArray(c) ? c : [c]).map((n) => n.tag).join();
export function main(): void {
	const n: N = { tag: 't', kids: [] };
	console.log(a(n), a('s'), a(1), a(false), a(null), a(undefined), a([n, ['x', null, [2]]]));
	console.log(d(n), d('q'), d(null), e(n), e(undefined), f([1, ['a', [2]]]), g(n), g([n, n]));
}
