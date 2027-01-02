// Node's `assert`. Its message names the two values; that of `assert(x)` has no source text.
import type { FunctionModule } from './functions';
import { DEEP } from './util';

export const ASSERT: FunctionModule = {
	node: 'assert',
	also: 'assert/strict',
	file: 'nodeAssert',
	called: 'ok',
	same: { strict: '', deepEqual: 'deepStrictEqual', notDeepEqual: 'notDeepStrictEqual' },
	strict: { equal: 'strictEqual', notEqual: 'notStrictEqual' },
	parts: {
		AssertionError: [
			[],
			`export class AssertionError extends Error {
	readonly code = 'ERR_ASSERTION';
	readonly actual: any;
	readonly expected: any;
	constructor(options: any) {
		super(options.message);
		this.name = 'AssertionError';
		this.actual = options.actual;
		this.expected = options.expected;
	}
}`,
		],
		failed: [
			['AssertionError'],
			`function failed(message: any, usual: string, actual: any, expected: any): void {
	if (message instanceof Error) throw message;
	const text = message === undefined ? usual : String(message);
	throw new AssertionError({ message: text, actual: actual, expected: expected });
}`,
		],
		told: [
			[],
			`function told(value: any): string {
	return typeof value === 'string' ? "'" + value + "'" : String(value);
}`,
		],
		ok: [
			['failed'],
			`export function ok(value: any, message?: any): void {
	if (!value) failed(message, 'The expression evaluated to a falsy value:', value, true);
}`,
		],
		fail: [
			['failed'],
			`export function fail(message?: any): void {
	failed(message, 'Failed', undefined, undefined);
}`,
		],
		equal: [
			['failed', 'told'],
			`export function equal(actual: any, expected: any, message?: any): void {
	if (actual != expected) failed(message, told(actual) + ' == ' + told(expected), actual, expected);
}`,
		],
		notEqual: [
			['failed', 'told'],
			`export function notEqual(actual: any, expected: any, message?: any): void {
	if (actual == expected) failed(message, told(actual) + ' != ' + told(expected), actual, expected);
}`,
		],
		strictEqual: [
			['failed', 'told'],
			String.raw`export function strictEqual(actual: any, expected: any, message?: any): void {
	if (actual === expected) return;
	const values = '\n\n' + told(actual) + ' !== ' + told(expected) + '\n';
	const said = message === undefined || message instanceof Error ? message : String(message) + values;
	failed(said, 'Expected values to be strictly equal:' + values, actual, expected);
}`,
		],
		notStrictEqual: [
			['failed', 'told'],
			`export function notStrictEqual(actual: any, expected: any, message?: any): void {
	if (actual === expected)
		failed(message, 'Expected "actual" to be strictly unequal to: ' + told(expected), actual, expected);
}`,
		],
		isDeepStrictEqual: DEEP,
		deepStrictEqual: [
			['failed', 'isDeepStrictEqual'],
			`export function deepStrictEqual(actual: any, expected: any, message?: any): void {
	if (!isDeepStrictEqual(actual, expected))
		failed(message, 'Expected values to be strictly deep-equal:', actual, expected);
}`,
		],
		notDeepStrictEqual: [
			['failed', 'isDeepStrictEqual'],
			`export function notDeepStrictEqual(actual: any, expected: any, message?: any): void {
	if (isDeepStrictEqual(actual, expected))
		failed(message, 'Expected "actual" not to be strictly deep-equal to', actual, expected);
}`,
		],
		match: [
			['failed', 'told'],
			`export function match(text: string, pattern: RegExp, message?: any): void {
	if (!pattern.test(text))
		failed(message, 'The input did not match the regular expression. Input: ' + told(text), text, pattern);
}`,
		],
		throws: [
			['failed'],
			`export function throws(run: () => any, expected?: any, message?: any): void {
	let thrown: any = undefined;
	let isThrown = false;
	try {
		run();
	} catch (e) {
		thrown = e;
		isThrown = true;
	}
	const note = typeof expected === 'string' ? expected : message;
	if (!isThrown) failed(note === undefined ? note : 'Missing expected exception: ' + note, 'Missing expected exception.', undefined, expected);
	if (expected instanceof RegExp && !expected.test(String(thrown)))
		failed(message, 'The input did not match the regular expression. Input: ' + String(thrown), thrown, expected);
}`,
		],
	},
};
