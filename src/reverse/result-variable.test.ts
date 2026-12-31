// `let result` that every `return` gives back is the function's name in VBA. One that starts with a
// value is a variable or constant of the program, and its value must not be lost.
import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

const vba = (body: string) =>
	reverseModules([
		{
			fileName: 'M.ts',
			source: `import { type Double } from './vba-helpers.js';\nexport function four(): Double {\n${body}\n}\n`,
		},
	]).modules[0]?.code ?? '';

it('keeps the value of a constant called result', () => {
	const code = vba('\tconst result = 4;\n\treturn result;');
	expect(code).toContain('Const result = 4');
	expect(code).toContain('four = result');
});

it('keeps the first value of a variable called result', () => {
	const code = vba('\tlet result: Double = 4;\n\treturn result;');
	expect(code).toMatch(/Dim result As Double\s+result = 4\s+four = result/);
});

it('writes the result variable of translated code as the name of the function', () => {
	const code = vba('\tlet result: Double = 0;\n\tresult = 4;\n\treturn result;');
	expect(code).toContain('four = 4');
	expect(code).not.toContain('result');
});

it('brings a VBA constant called Result back', () => {
	const source = 'Function Four() As Double\n    Const Result = 4\n    Four = Result\nEnd Function\n';
	const [module] = translateModules([{ name: 'M', kind: 'standard', source }]).modules;
	const back = reverseModules([{ fileName: 'M.ts', source: module?.code ?? '' }]).modules[0]?.code;
	expect(back).toContain('Const Result = 4');
	expect(back).toContain('Four = Result');
});
