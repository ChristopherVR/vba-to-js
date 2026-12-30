// Conditional compilation and comments through a translation and back.
import { describe, expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModules } from './index';
import { closeness } from './test-support/vba-compare';

const lines = (...list: string[]): string => `${list.join('\n')}\n`;

function around(source: string, kind: 'standard' | 'class' = 'standard', constants = {}) {
	const { modules } = translateModules([{ name: 'M', kind, source }], {
		sourceMap: false,
		constants,
	});
	const back = reverseModules(modules.map((m) => ({ fileName: m.fileName, source: m.code })));
	expect(back.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	return { ts: modules[0]?.code ?? '', vba: back.modules[0]?.code.replace(/\r/g, '') ?? '' };
}

/** The source as one side of its `#If VBA7` blocks. */
function side(source: string, vba7: boolean): string {
	const open: boolean[] = [];
	return source
		.split('\n')
		.filter((line) => {
			if (/^\s*#If VBA7 Then$/.test(line)) open.push(vba7);
			else if (/^\s*#Else$/.test(line)) open.push(!open.pop());
			else if (/^\s*#End If$/.test(line)) open.pop();
			else return open.every(Boolean);
			return false;
		})
		.join('\n');
}

const PROGRAM = [
	'Option Explicit',
	'Private Type Info',
	'    h As Long',
	'    n As Long',
	'End Type',
	'Private total As Long',
	'Public Function F(ByVal x As Long) As Long',
	'    If x > 2 Then',
	'        F = 1',
	'        Exit Function',
	'    End If',
	'    F = x',
	'End Function',
	'Public Sub Main()',
	'    Dim i As Long',
	'    Dim d As Object',
	'    For i = 1 To 3',
	'        Select Case i * 2',
	'            Case 2',
	'                total = 1',
	'            Case Else',
	'                total = 2',
	'        End Select',
	'    Next',
	'    With d',
	'        .Item = F(i)',
	'    End With',
	'    Do While i < 9',
	'        i = i + 1',
	'    Loop',
	'End Sub',
	'Public Sub Handled()',
	'    Dim n As Long',
	'    On Error GoTo Oops',
	'    While n < 3',
	'        n = n + 1',
	'    Wend',
	'    Exit Sub',
	'Oops:',
	'    n = 1',
	'    Resume',
	'End Sub',
];

describe('conditional compilation', () => {
	it('comes back with every branch, wherever it stands', () => {
		const plain = lines(...PROGRAM);
		// Each line in a block of its own, whose branches are the same: both sides are the program.
		PROGRAM.forEach((line, i) => {
			if (i === 0) return;
			const block = ['#If VBA7 Then', line, '#Else', line, '#End If'];
			const { vba } = around(lines(...PROGRAM.slice(0, i), ...block, ...PROGRAM.slice(i + 1)));
			expect(vba, line).toMatch(/^#Else$/m);
			for (const vba7 of [true, false])
				expect(closeness(plain, side(vba, vba7)), `${line} (${vba7})`).not.toBe('different');
		});
	});

	it('keeps #Const, nested blocks, comments and Declare statements', () => {
		const { ts, vba } = around(
			lines(
				"#Const DEBUGGING = 1 ' switch",
				'#If VBA7 Then',
				'    Private Declare PtrSafe Sub Sleep Lib "kernel32" (ByVal ms As LongPtr)',
				'#Else',
				"    ' before Office 2010",
				'    Private Declare Sub Sleep Lib "kernel32" (ByVal ms As Long)',
				'#End If',
				'Sub Main()',
				'    #If DEBUGGING Then',
				'        #If Mac Then',
				'            Debug.Print "mac"',
				'        #End If',
				'    #Else',
				'        Debug.Print "release"',
				'    #End If',
				'End Sub',
			),
		);
		expect(ts).toContain('// @vba:off             Debug.Print "mac"');
		for (const line of [
			"#Const DEBUGGING = 1 ' switch",
			"    ' before Office 2010",
			'    Private Declare Sub Sleep Lib "kernel32" (ByVal ms As Long)',
			'        #If Mac Then',
			'            Debug.Print "mac"',
			'        Debug.Print "release"',
		])
			expect(vba.split('\n')).toContain(line);
	});

	it('makes comments of the lines where the code moved out of their block', () => {
		const { vba } = around(
			lines(
				'Sub Main()',
				'    #If VBA7 Then',
				'        Static n As Long',
				'        n = n + 1',
				'    #Else',
				'        n = 2',
				'    #End If',
				'End Sub',
			),
		);
		expect(vba).toContain("'     #If VBA7 Then");
		expect(vba).not.toMatch(/^\s*#/m);
	});

	it('makes comments of a block around the Exit or the label of a handler', () => {
		const head = ['Function L(ByVal a) As Long', '    On Error GoTo Bad', '    L = UBound(a)'];
		const exit = '    Exit Function';
		const tail = ['    L = 0', 'End Function'];
		const both = (line: string) => ['#If VBA7 Then', line, '#Else', line, '#End If'];
		for (const middle of [
			[...both(exit), 'Bad:'],
			[exit, ...both('Bad:')],
		]) {
			const { vba } = around(lines(...head, ...middle, ...tail));
			expect(vba).not.toMatch(/^\s*#/m);
			expect(vba.match(/^Bad:$/gm)).toHaveLength(1);
			expect(vba.match(/^\s*Exit Function$/gm)).toHaveLength(1);
		}
		const { vba } = around(lines(...head, exit, 'Bad:', ...both('    L = 1'), ...tail));
		expect(vba.match(/^\s*#/gm)).toHaveLength(3);
	});

	it('makes comments of the lines when the constants were given', () => {
		const source = lines('#If Mine Then', 'Private n As Long', '#End If', 'Sub Main()', 'End Sub');
		const { vba } = around(source, 'standard', { Mine: 1 });
		expect(vba).toContain("' #If Mine Then\nPrivate n As Long\n' #End If\n");
	});

	it('runs the branch that is compiled', async () => {
		const source = lines(
			'Sub Main()',
			'    Dim i As Long',
			'    #If Mac Then',
			'    For i = 1 To 9',
			'    #Else',
			'    For i = 1 To 2',
			'    #End If',
			'        Debug.Print i',
			'    Next',
			'End Sub',
		);
		const run = await translateAndRun([{ name: 'M', kind: 'standard', source }], 'M', 'Main');
		expect(run.printed).toEqual([' 1 ', ' 2 ']);
	});
});

describe('comments', () => {
	it('stay on the lines they are on', () => {
		const source = lines(
			"Option Explicit",
			"Public Enum Color ' enum",
			"    ' above",
			"    Red = 1 ' red",
			"    ' below",
			"End Enum ' end enum",
			"Private Type Pair ' type",
			"    a As Long ' a",
			"End Type ' end type",
			"Public Sub Main() ' main",
			"    Dim i As Long ' i",
			"    If i = 0 Then ' then",
			"        i = 1 ' set",
			"        ' last in then",
			"    ElseIf i = 2 Then ' elseif",
			"        i = 2",
			"    Else ' else",
			"        ' only a comment",
			"    End If ' end if",
			"    For i = 1 To 3 ' for",
			"        Debug.Print i",
			"        ' last in for",
			"    Next ' next",
			"    Select Case i * 2",
			"        Case 1 To 5 ' range",
			"            i = 1",
			"        Case Else ' other",
			"    End Select ' end select",
			"    Do While i < 3 ' do",
			"        i = i + 1",
			"    Loop ' loop",
			"    With Err ' with",
			"        .Clear",
			"    End With ' end with",
			"    ' If False Then",
			"    '     Debug.Print 1",
			"    ' End If",
			"End Sub ' end main",
		);
		const { vba } = around(source);
		expect(vba.split('\n').slice(2).join('\n')).toBe(source);
	});

	it('stay with the code a handler resumes at', () => {
		const { vba } = around(
			lines(
				'Sub Main()',
				'    On Error GoTo Bad',
				'    Debug.Print 1 / 0',
				'Done:',
				"    ' clean up",
				"    Debug.Print 1 ' one",
				'    Exit Sub',
				'Bad:',
				"    ' log",
				"    Debug.Print 2 ' two",
				"    Resume Done ' back",
				'End Sub',
			),
		);
		const at = (text: string): number => vba.indexOf(text);
		const order = ['Done:', "' clean up", "' one", 'Bad:', "' log", "' two", "' back", 'End Sub'];
		expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
		expect(order.every((text) => at(text) >= 0)).toBe(true);
	});

	it('are all kept in a state machine and beside lines without TypeScript', () => {
		const source = lines(
			"Option Explicit ' 1",
			'Private Declare PtrSafe Function T Lib "kernel32" Alias "GetTickCount" () As Long \' 2',
			"Sub Main() ' 3",
			"    On Error GoTo Oops ' 4",
			"    While T < 3 ' 5",
			"        Debug.Print 1 ' 6",
			"    Wend ' 7",
			"    ' 8",
			"    If T = 1 Then ' 9",
			"        Debug.Print 2 ' 10",
			"    Else ' 11",
			"        Debug.Print 3 ' 12",
			"    End If ' 13",
			"    Exit Sub ' 14",
			"Oops: ' 15",
			"    Resume Next ' 16",
			"End Sub ' 17",
		);
		const { ts, vba } = around(source);
		for (let n = 1; n <= 17; n++) {
			expect(ts.match(new RegExp(`// ${n}$`, 'gm')), `${n}`).toHaveLength(1);
			expect(vba.match(new RegExp(`' ${n}$`, 'gm')), `${n}`).toHaveLength(1);
		}
	});
});
