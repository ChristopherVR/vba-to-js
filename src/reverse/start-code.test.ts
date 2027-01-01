// Files that do something when JavaScript loads them: scripts, `main();` at the end, registrations.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function script(source: string, entry = 'app.main') {
	const { modules, diagnostics } = reverseModules([{ fileName: 'app.ts', source }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const code = modules.find((m) => m.name === 'app')?.code ?? '';
	return { code, printed: await runVba(modules, entry) };
}

it('writes the statements of a script as a procedure', async () => {
	const { code, printed } = await script(`const names = ['ann', 'bob'];
let n = 0;
for (const name of names) n += name.length;
// The end.
const text = names.join('+');
console.log(text, n, twice(n));
function twice(x: number): number {
	return x * 2;
}
`);
	expect(printed).toEqual({ lines: ['ann+bob 6 12'], error: null });
	expect(code).toMatch(/Public Sub main\(\)[^]*Dim text[^]*End Sub[^]*Function twice/);
});

it('keeps a variable that the functions of a script use in the module', async () => {
	const { printed } = await script(`const a = [1, 2];
console.log(a.length);
let hits = a.length;
function hit(): void { hits++; }
hit();
console.log(hits);
`);
	expect(printed).toEqual({ lines: ['2', '3'], error: null });
});

it.each(['main();', 'void main();', 'main().catch((e) => { console.error(e); process.exit(1); });'])(
	'leaves out the call that starts the program: %s',
	async (last) => {
		const { code, printed } = await script(
			`async function main(): Promise<void> {\n\tconsole.log('once');\n}\n${last}\n`,
		);
		expect(printed).toEqual({ lines: ['once'], error: null });
		expect(code).toContain('Public Sub main()');
		expect(code).not.toContain('startUp');
	},
);

it('leaves out the call in a test for the main module', async () => {
	const { printed } = await script(
		`export function main(): void {\n\tconsole.log('once');\n}\nif (require.main === module) {\n\tmain();\n}\n`,
	);
	expect(printed).toEqual({ lines: ['once'], error: null });
});

it('runs a call that is no start of the program when the module is used', async () => {
	const { printed } = await script(
		`let n = 0;\nfunction more(): void { n += 5; }\nmore();\nmore();\nexport function main(): void { console.log(n); }\n`,
	);
	expect(printed).toEqual({ lines: ['10'], error: null });
});
