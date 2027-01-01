// Replacements that are texts or functions, which only shows when it runs.
type Rep = string | ((...m: string[]) => string);
const table: [RegExp, Rep][] = [
	[/b/g, 'x$&'],
	[/(a)(z)?/g, (m, t, z) => `<${m}${t}${z ?? '-'}>`],
	[/(\d)/g, (...a) => `[${a.length}:${a[1]}]`],
	[/q/, () => 'Q'],
];
const named: Record<string, (s: string) => string> = {
	up: (s) => s.toUpperCase(),
	dup: (s) => s + s,
};
export function main(): void {
	let s = 'abq7az';
	for (const [re, to] of table) s = typeof to === 'string' ? s.replace(re, to) : s.replace(re, to);
	console.log(s);
	for (const k of Object.keys(named)) console.log('a-b'.replace(/[ab]/g, named[k]!));
	const by = (re: RegExp, f: (m: string, n: string) => string) => (t: string) => t.replace(re, f);
	console.log(by(/(\d+)/g, (_, n) => String(Number(n) * 2))('a10b20'));
}
