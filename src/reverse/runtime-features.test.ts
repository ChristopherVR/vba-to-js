// Globals and run-time features of TypeScript: what they become across modules, and the forms that
// have no VBA rendering, each with its reason. What runs is in __substitutes__.
import { describe, expect, it } from 'vitest';
import { reverseModules, type ReverseResult } from './index';
import { runVba } from './test-support/execute';

const reverse = (source: string): ReverseResult =>
	reverseModules([{ fileName: 'Main.ts', source: `${source}\n` }]);

const messages = (result: ReverseResult, severity: string): string =>
	result.diagnostics
		.filter((d) => d.severity === severity)
		.map((d) => d.message)
		.join('\n');

const code = (result: ReverseResult, name = 'Main'): string =>
	result.modules.find((m) => m.name === name)?.code.replace(/\r\n/g, '\n') ?? '';

describe('run-time features without a VBA form', () => {
	const inMain = (body: string): string =>
		`export function main(given: string): void {\n${body}\n}`;
	const cases: [string, string, RegExp][] = [
		[
			'eval of a text made at run time',
			inMain('eval(given);'),
			/eval has a VBA form for a constant/,
		],
		[
			'eval of a text that is no code',
			inMain("eval('1 +');"),
			/eval has a VBA form for a constant/,
		],
		[
			'new Function of a parameter',
			inMain('new Function(given)();'),
			/new Function has a VBA form/,
		],
		[
			'new Function that uses a name around it, which it cannot see',
			inMain("const x = 1;\nconsole.log(x, new Function('return x')());"),
			/new Function has a VBA form/,
		],
		['a timer given a text', inMain('setTimeout(given, 5);'), /a text to run as code has none/],
		['a timer given a constant text', inMain("setTimeout('f()', 5);"), /text to run as code/],
		['an unknown trap', inMain('new Proxy({}, { getPrototypeOf: () => null });'), /This Proxy has/],
		['a handler of unknown traps', inMain('new Proxy({}, JSON.parse(given));'), /This Proxy has/],
		[
			'a Proxy of a class instance',
			`class A { x = 1; }\n${inMain('new Proxy(new A(), { get: () => 1 });')}`,
			/A Proxy has a VBA form for an object literal/,
		],
		['other methods of Reflect', inMain('Reflect.getPrototypeOf({});'), /This use of Reflect/],
		[
			'a member named by a symbol',
			"const K = Symbol('k');\nexport class A { [K]() { return 1; } }\nexport const key = K;",
			/named by a symbol/,
		],
		['a module that is not of the program', inMain("require('http');"), /VBA has no packages/],
		[
			'other functions of a module of Node',
			inMain("require('fs').watch('x');"),
			/Of Node's 'fs' these have a VBA form: existsSync/,
		],
		['a module named at run time', inMain('require(given);'), /require has a VBA form/],
		['an unknown global', inMain('console.log(globalThis.document);'), /globalThis has a VBA form/],
		[
			'a request with a signal',
			inMain("fetch('x', { signal: undefined });"),
			/fetch has a VBA form/,
		],
		[
			'options only known at run time',
			'export function main(o: RequestInit): void { fetch("x", o); }',
			/fetch has a VBA form/,
		],
		[
			'other members of Intl',
			inMain("new Intl.PluralRules('en').select(1);"),
			/Intl has a VBA form/,
		],
		[
			'a locale only known at run time',
			inMain('console.log((1).toLocaleString(given));'),
			/constant locale/,
		],
		[
			'a time zone',
			inMain("console.log(new Date(2024, 1, 1).toLocaleString('en-US', { timeZone: 'UTC' }));"),
			/constant locale and constant options/,
		],
		[
			'the identity of two dates',
			inMain('const a = new Date(2024, 1, 1), b = new Date(2024, 1, 1);\nconsole.log(a === b);'),
			/whether they are one object/,
		],
		['the text of a date', inMain('console.log(`${new Date(2024, 1, 1)}`);'), /The text of a Date/],
		['Promise.withResolvers', inMain('Promise.withResolvers();'), /This use of Promise/],
	];
	for (const [name, source, reason] of cases)
		it(`refuses ${name}`, () => {
			const result = reverse(source);
			expect(messages(result, 'error')).toMatch(reason);
			for (const { message } of result.diagnostics.filter((d) => d.severity === 'error'))
				expect(message).toMatch(/: \S/);
		});
});

describe('run-time features across the program', () => {
	it('loads a module of the program by its constant path', async () => {
		const result = reverseModules([
			{
				fileName: 'Main.ts',
				source: `declare function require(path: string): any;
export async function main(): Promise<void> {
	const m = await import('./Tools');
	console.log(m.triple(3), m.LIMIT);
	const { triple: t } = require('./Tools');
	console.log(t(5));
}
`,
			},
			{
				fileName: 'Tools.ts',
				source:
					'export const LIMIT = 10;\nexport function triple(n: number): number {\n\treturn n * 3;\n}\n',
			},
		]);
		expect(messages(result, 'error')).toBe('');
		expect(await runVba(result.modules, 'Main.main')).toEqual({
			lines: ['9 10', '15'],
			error: null,
		});
	});

	it('calls a function of the module held in a variable', async () => {
		const result = reverse(`function total(): number {
	return 3;
}
export function main(): void {
	const f = total;
	console.log(f());
}`);
		expect(await runVba(result.modules, 'Main.main')).toEqual({ lines: ['3'], error: null });
	});

	it('says that weak references are strong', () => {
		const result = reverse(`export function main(): void {
	const o = { a: 1 };
	const ref = new WeakRef(o);
	const map = new WeakMap<object, number>();
	const set = new WeakSet<object>();
	map.set(o, 1);
	set.add(o);
	console.log(ref.deref()?.a, map.has(o), set.has(o));
}`);
		const warnings = messages(result, 'warning');
		expect(warnings).toMatch(/A WeakRef is the object itself, a strong reference/);
		expect(warnings).toMatch(/A WeakMap .* holds strong references/);
		expect(warnings).toMatch(/A WeakSet .* holds strong references/);
	});

	it('keeps the value of an entry procedure while the queue runs', () => {
		const text = code(
			reverse(
				"export function main(): number {\n\tqueueMicrotask(() => console.log('job'));\n\treturn 4;\n}",
			),
		);
		expect(text).toMatch(/JobsStart[\s\S]*= 4\n[\s\S]*JobsRun\n\s+main = /);
	});

	const early = /started without being awaited, and VBA runs it to its end/;

	it('divides an async function that is not awaited at an await in a switch', () => {
		const result =
			reverse(`const wait = (): Promise<void> => new Promise((ok) => setTimeout(ok, 1));
async function job(n: number): Promise<void> {
	switch (n) {
		case 1:
			await wait();
			console.log('one');
	}
}
export function main(): void {
	void job(1);
	console.log('main');
}`);
		expect(messages(result, 'warning')).not.toMatch(early);
	});

	it('warns where an async function that is not awaited cannot be divided at its awaits', () => {
		const result =
			reverse(`const wait = (): Promise<void> => new Promise((ok) => setTimeout(ok, 1));
class Work {
	done(): void {
		console.log('done');
	}
}
class Jobs extends Work {
	async job(): Promise<void> {
		try {
			await wait();
		} finally {
			super.done();
		}
	}
}
export function main(): void {
	void new Jobs().job();
	console.log('main');
}`);
		expect(messages(result, 'warning')).toMatch(early);
	});

	it('never writes code that runs text, a shell or the VBA project', () => {
		const result = reverse(`export function main(given: string): void {
	console.log(eval('1 + 1'), new Function('a', 'return a')(given));
	eval(given);
	setTimeout(given, 1);
}`);
		for (const m of result.modules)
			expect(m.code).not.toMatch(
				/VBProject|VBComponents|CodeModule|\bShell\b|\bEvaluate\b|Application\.Run|WScript/i,
			);
	});
});
