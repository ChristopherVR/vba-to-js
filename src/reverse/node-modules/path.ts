// Node's `path` as it is on Windows, where VBA runs.
import type { FunctionModule } from './functions';

export const PATH: FunctionModule = {
	node: 'path',
	file: 'nodePath',
	parts: {
		sep: [[], String.raw`export const sep = '\\';`],
		delimiter: [[], `export const delimiter = ';';`],
		rootOf: [
			[],
			String.raw`function rootOf(p: string): string {
	const found = /^(?:[\\/]{2}[^\\/]+[\\/]+[^\\/]+[\\/]?|[A-Za-z]:[\\/]?|[\\/])/.exec(p);
	return found ? found[0] : '';
}`,
		],
		normalize: [
			['rootOf'],
			String.raw`export function normalize(p: string): string {
	const root = rootOf(p).replace(/\//g, '\\');
	const out: string[] = [];
	for (const part of p.slice(root.length).split(/[\\/]+/)) {
		if (part === '' || part === '.') continue;
		const last = out.length ? out[out.length - 1] : '';
		if (part !== '..') out.push(part);
		else if (last !== '' && last !== '..') out.pop();
		else if (!root.endsWith('\\')) out.push('..');
	}
	if (!out.length) return root === '' ? '.' : root.endsWith(':') ? root + '.' : root;
	return root + out.join('\\') + (/[\\/]$/.test(p) ? '\\' : '');
}`,
		],
		join: [
			['normalize'],
			String.raw`export function join(...parts: string[]): string {
	return normalize(parts.filter((p) => p !== '').join('\\'));
}`,
		],
		isAbsolute: [
			[],
			String.raw`export function isAbsolute(p: string): boolean {
	return /^(?:[A-Za-z]:)?[\\/]/.test(p);
}`,
		],
		resolve: [
			['normalize'],
			String.raw`export function resolve(...parts: string[]): string {
	let whole: string = $CurrentFolder();
	for (const p of parts) {
		if (p === '') continue;
		if (/^(?:[A-Za-z]:|[\\/]{2})/.test(p)) whole = p;
		else if (/^[\\/]/.test(p)) whole = whole.slice(0, 2) + p;
		else whole = whole + '\\' + p;
	}
	const made = normalize(whole);
	return made.length > 3 && made.endsWith('\\') ? made.slice(0, made.length - 1) : made;
}`,
		],
		relative: [
			['resolve'],
			String.raw`export function relative(from: string, to: string): string {
	const a = resolve(from).split('\\');
	const b = resolve(to).split('\\');
	let same = 0;
	while (same < a.length && same < b.length && a[same].toLowerCase() === b[same].toLowerCase()) same++;
	if (same === 0) return resolve(to);
	const out: string[] = [];
	for (let i = same; i < a.length; i++) if (a[i] !== '') out.push('..');
	for (let i = same; i < b.length; i++) if (b[i] !== '') out.push(b[i]);
	return out.join('\\');
}`,
		],
		format: [
			[],
			String.raw`export function format(parts: any): string {
	const base: string = parts.base || (parts.name || '') + (parts.ext || '');
	const dir: string = parts.dir || parts.root || '';
	return dir === '' ? base : dir === parts.root ? dir + base : dir + '\\' + base;
}`,
		],
		dirname: [
			['rootOf'],
			String.raw`export function dirname(p: string): string {
	const root = rootOf(p);
	const rest = p.slice(root.length).replace(/[\\/]+$/, '');
	const at = Math.max(rest.lastIndexOf('/'), rest.lastIndexOf('\\'));
	if (at >= 0) return root + rest.slice(0, at).replace(/[\\/]+$/, '');
	return root === '' ? '.' : root;
}`,
		],
		basename: [
			[],
			String.raw`export function basename(p: string, ending: string = ''): string {
	const name = p.replace(/^[A-Za-z]:/, '').replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '');
	return ending !== '' && name !== ending && name.endsWith(ending) ? name.slice(0, name.length - ending.length) : name;
}`,
		],
		extname: [
			['basename'],
			String.raw`export function extname(p: string): string {
	const name = basename(p);
	const at = name.lastIndexOf('.');
	return at <= 0 || name === '..' ? '' : name.slice(at);
}`,
		],
		parse: [
			['rootOf', 'dirname', 'basename', 'extname'],
			String.raw`export function parse(p: string): { root: string; dir: string; base: string; ext: string; name: string } {
	const base = basename(p);
	const ext = extname(p);
	const dir = dirname(p);
	return { root: rootOf(p), dir: dir === '.' && !/^\.[\\/]/.test(p) ? '' : dir, base, ext, name: basename(p, ext) };
}`,
		],
	},
};
