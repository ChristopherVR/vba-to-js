import { describe, expect, it } from 'vitest';
import { browserPlatform, MemoryFileSystem } from '../helpers/index';
import { translateAndRun } from './test-support/run';

describe('record fields that hold the null string', () => {
	it('go to a file and to Len as empty text', async () => {
		const source = `Private Type R
S As String
N As Long
End Type
Sub Main()
Dim r As R, q As R
Debug.Print StrPtr(r.S) = 0; Len(r)
r.N = 5
Open "C:\\r.bin" For Binary As #1
Put #1, 1, r
Get #1, 1, q
Close #1
Debug.Print q.N; Len(q.S); StrPtr(r.S) = 0
End Sub`;
		const platform = browserPlatform({ files: new MemoryFileSystem() });
		const { printed, error } = await translateAndRun(
			[{ name: 'M', kind: 'standard', source }],
			'M',
			'Main',
			{},
			{ platform },
		);
		expect(error).toBeNull();
		expect(printed).toEqual(['True 12 ', ' 5  0 True']);
	});
});
