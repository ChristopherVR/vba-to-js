// What programs take of Node's `util`. (`util.inherits` is read by constructor-functions.ts.)
import type { FunctionModule, Part } from './functions';

/** `isDeepStrictEqual(a, b)`, which `assert` has too. */
export const DEEP: Part = [
	[],
	`export function isDeepStrictEqual(a: any, b: any): boolean {
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (!isDeepStrictEqual(a[i], b[i])) return false;
		return true;
	}
	if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
	if (a instanceof Date || b instanceof Date)
		return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
	if (a === b) return true;
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) return false;
	for (const key of keys) if (!(key in b) || !isDeepStrictEqual(a[key], b[key])) return false;
	return true;
}`,
];

export const UTIL: FunctionModule = {
	node: 'util',
	file: 'nodeUtil',
	read: ['inherits'],
	parts: {
		isDeepStrictEqual: DEEP,
		promisify: [
			[],
			`export function promisify(run: any): any {
	return (...args: any[]) =>
		new Promise<any>((resolve, reject) => {
			const done = (error: any, value: any): void => {
				if (error) reject(error);
				else resolve(value);
			};
			run(...args, done);
		});
}`,
		],
	},
};
