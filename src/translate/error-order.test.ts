// Which of two errors a store raises: `obj.Prop = value` with `obj` Nothing, and an index that does
// not exist, where evaluating the value has effects of its own.
import { describe, expect, it } from 'vitest';
import { translateModules, type TranslateOptions } from './index';
import { translateAndRun } from './test-support/run';

const program = (handler: string, statement: string) => [
	{
		name: 'M',
		kind: 'standard' as const,
		source: `Private Type Row
Total As Long
End Type
Private Function Sum() As Long
Debug.Print "sum"
Sum = 1
End Function
Sub Main()
Dim rows(1 To 3) As Row, i As Long, item As Item
${handler}
i = 9
${statement}
Debug.Print Err.Number
End Sub`,
	},
	{
		name: 'Item',
		kind: 'class' as const,
		source: 'Public Field As Long\nPublic Property Let Total(ByVal n As Long)\nEnd Property',
	},
];

const RESUME = 'On Error Resume Next';

async function printed(statement: string, options: TranslateOptions = {}): Promise<string> {
	const { printed: lines } = await translateAndRun(
		program(RESUME, statement),
		'M',
		'Main',
		{},
		{},
		options,
	);
	return lines.map((l) => l.trim()).join(', ');
}

const code = (handler: string, statement: string, options: TranslateOptions = {}): string =>
	translateModules(program(handler, statement), options).modules[0]!.code;

describe('the error a store raises first', () => {
	it('is 91 for the property of an object that is Nothing, where errors are handled', async () => {
		expect(await printed('item.Total = Sum()')).toBe('91');
		// A field is found once the value is there.
		expect(await printed('item.Field = Sum()')).toBe('sum, 91');
		expect(code('', 'item.Total = Sum()')).toContain('item.Total = Sum();');
	});

	it('comes after the value for a constant index outside constant bounds', async () => {
		expect(await printed('rows(9).Total = Sum()')).toBe('sum, 9');
		expect(await printed('rows(2).Total = Sum()')).toBe('sum, 0');
	});

	it('comes after the value for any index with overflowChecks', async () => {
		expect(await printed('rows(i).Total = Sum()', { overflowChecks: true })).toBe('sum, 9');
		expect(code('', 'rows(i).Total = Sum()')).toContain('(rows[i]!).Total = Sum();');
		expect(code('', 'rows(i).Total = Sum()', { overflowChecks: true })).toContain(
			'vbStoreProperty(Sum(), (nextValue) => ((rows[i]!).Total = nextValue));',
		);
	});
});
