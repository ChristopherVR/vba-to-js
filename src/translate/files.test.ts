import { expect, it } from 'vitest';
import { browserPlatform, MemoryFileSystem } from '../helpers/index';
import { reverseModules } from '../reverse/index';
import { translateAndRun } from './test-support/run';

const sample = [
	{
		name: 'Reports',
		kind: 'standard' as const,
		source: `Sub Main()
Dim v As String, n As Integer
Open "results.csv" For Output As #1
Write #1, "A,B",
Write #1, 17
Close #1
Open "results.csv" For Input As #2
Input #2, v, n
Close
Debug.Print v & ":" & n
End Sub`,
	},
];

it('requires an explicit memory file system', async () => {
	const result = await translateAndRun(sample, 'Reports', 'Main');
	expect(result.error).toMatchObject({ number: 445 });
});

it('round trips edited operands and a trailing separator, including a target named v', async () => {
	const platform = browserPlatform({ files: new MemoryFileSystem() });
	const result = await translateAndRun(sample, 'Reports', 'Main', {}, { platform });
	expect(result.error).toBeNull();
	expect(result.printed).toEqual(['A,B:17']);
	const reverse = reverseModules(
		result.result.modules.map((m) => ({
			fileName: m.fileName,
			source: m.code.replaceAll('results.csv', 'new.csv'),
		})),
	);
	expect(reverse.diagnostics).toEqual([]);
	const code = reverse.modules[0]?.code;
	expect(code).toContain('Open "new.csv" For Output As #1');
	expect(code).toContain('Write #1, "A,B",');
	expect(code).toContain('Input #2, v, n');
});

it('exposes the memory file system to nested scripting objects without sharing sessions', async () => {
	const project = [
		{
			...sample[0]!,
			source: `Sub Main()
Dim files As Object, stream As Object
Set files = CreateObject("Scripting.FileSystemObject")
Debug.Print CStr(files.FileExists("test.txt"))
Set stream = files.CreateTextFile("test.txt", True)
stream.WriteLine "record"
stream.Close
Debug.Print CStr(files.FileExists("test.txt"))
End Sub`,
		},
	];
	for (let i = 0; i < 2; i++) {
		const result = await translateAndRun(
			project,
			'Reports',
			'Main',
			{},
			{ platform: browserPlatform({ files: new MemoryFileSystem() }) },
		);
		expect(result.error).toBeNull();
		expect(result.printed).toEqual(['False', 'True']);
	}
});
