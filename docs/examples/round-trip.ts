import { reverseModule } from 'vba-to-js/reverse';
import { translateModule } from 'vba-to-js/translate';

const vba = [
	'Attribute VB_Name = "Loops"',
	'Option Explicit',
	'',
	'Public Function SumTo(ByVal n As Long) As Long',
	'    Dim i As Long',
	'    For i = 1 To n',
	'        SumTo = SumTo + i',
	'    Next i',
	'End Function',
	'',
].join('\r\n');

// VBA to TypeScript, then the TypeScript back to VBA.
const ts = translateModule({ name: 'Loops', kind: 'standard', source: vba });
const back = reverseModule({ fileName: ts.fileName, source: ts.code });

console.log(ts.code);
console.log(back.code);
