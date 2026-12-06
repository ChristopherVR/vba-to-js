import { compileProgram } from 'vba-to-js/compile';
import { toStr } from 'vba-to-js/host';
import { createBook, makeGlobals } from './lib/spreadsheet';

// A small spreadsheet object model (lib/spreadsheet.ts): sheets, Range and Cells with Value as
// the default member, and a Worksheets collection For Each can walk.
const book = createBook(['Data']);
const output: string[] = [];
const program = compileProgram({
	modules: [
		{
			name: 'Module1',
			kind: 'standard',
			source: [
				'Sub FillTable()',
				'    Dim r As Long, total As Long',
				'    Range("A1").Value = "n"',
				'    Range("B1").Value = "n cubed"',
				'    For r = 2 To 5',
				'        Cells(r, 1) = r - 1',
				'        Cells(r, 2) = (r - 1) ^ 3',
				'        total = total + Cells(r, 2)',
				'    Next',
				'    Range("B6") = total',
				'    Debug.Print Worksheets("Data").Name, Range("B6").Address, Range("B6")',
				'End Sub',
			].join('\r\n'),
		},
	],
	globalObject: makeGlobals(book),
	session: { debug: { print: (line) => output.push(line) } },
});

const result = await program.run('FillTable');
console.log(result.status, output);
const sheet = book.sheets[0]!;
console.log([...sheet.cells].map(([address, value]) => `${address}=${toStr(value)}`).join(' '));
program.dispose();
