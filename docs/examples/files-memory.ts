import { MemoryFileSystem, browserPlatform } from 'vba-to-js/browser';
import { compileProgram } from 'vba-to-js/compile';

// An in-memory file system with one input file. It runs in any engine, a browser included.
const files = new MemoryFileSystem({ files: { 'sales.csv': 'North,120\r\nSouth,80\r\n' } });

const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Sub Main()',
				'    Dim region As String, amount As Long, total As Long',
				'    Open "sales.csv" For Input As #1',
				'    Do Until EOF(1)',
				'        Input #1, region, amount',
				'        total = total + amount',
				'    Loop',
				'    Close #1',
				'    Open "total.txt" For Output As #2',
				'    Print #2, "Total:"; total',
				'    Close #2',
				'    Debug.Print Dir("*.txt"), FileLen("total.txt")',
				'End Sub',
			].join('\r\n'),
		},
	],
	session: {
		platform: browserPlatform({ files }),
		debug: { print: (line) => console.log(line) },
	},
});

const result = await program.run('Main');
console.log(result.status);
// The page reads what the macro wrote.
const written = files.read(files.parse('total.txt'));
console.log(JSON.stringify(new TextDecoder().decode(written)));
