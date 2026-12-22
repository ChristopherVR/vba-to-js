import { describe, expect, it } from 'vitest';
import { translateAndRun } from './test-support/run';

const source = `Sub Change(ByRef a)
a = a + 1
End Sub
Sub Main()
total = total + 1
Change total
Debug.Print total
Again
End Sub
Sub Again()
total = total + 1
Debug.Print total
End Sub`;

describe('undeclared names of a module without Option Explicit', () => {
	const run = (host: Record<string, unknown>) =>
		translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main', host);

	it('are variables of each procedure where the host object has no such member', async () => {
		const host = {};
		const { printed, error } = await run(host);
		expect(error).toBeNull();
		expect(printed).toEqual([' 2 ', ' 1 ']);
		expect(host).toEqual({});
	});

	it('are the members of the host object it has, passed by value as every property', async () => {
		const host = { Total: 5 };
		const { printed, error } = await run(host);
		expect(error).toBeNull();
		expect(printed).toEqual([' 6 ', ' 7 ']);
		expect(host).toEqual({ Total: 7 });
	});
});
