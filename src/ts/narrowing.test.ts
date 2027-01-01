// Where a comparison is told the declared type, and where TypeScript needs no telling.
import { describe, expect, it } from 'vitest';
import { translateModules } from '../translate/index';

const HEAD = `Private Enum Tok
    tkA
    tkB
    tkC
End Enum
Private st As Tok, n As Long, s As String, done As Boolean
Private Sub Nx()
    st = (st + 1) Mod 3: n = n + 1: s = s & "x": done = Not done
End Sub
`;

/** The comparisons written with the declared type in the translation of a procedure's body. */
function told(body: string): string[] {
	const source = `${HEAD}Public Sub Main()\n${body}\nEnd Sub\n`;
	const { modules } = translateModules([{ name: 'M', kind: 'standard', source }]);
	const main = (modules[0]?.code ?? '').split('function Main')[1] ?? '';
	return [...main.matchAll(/\((\w+) as (\w+)\) [!=]== [^)\s]+/g)].map((m) => m[0]);
}

describe('comparisons with what TypeScript believes', () => {
	it.each([
		['an Enum', 'If st = tkA Then\nNx\nIf st = tkB Then n = 0\nEnd If', '(st as Tok) === Tok.tkB'],
		['a number', 'If n = 1 Then\nNx\nIf n = 2 Then n = 0\nEnd If', '(n as number) === 2'],
		['a text', 'If s = "a" Then\nNx\nIf s = "ax" Then n = 0\nEnd If', "(s as string) === 'ax'"],
		['a Boolean', 'done = False\nNx\nIf done = True Then n = 0', '(done as boolean) === true'],
		['an assignment', 'st = tkA\nNx\nIf st <> tkC Then n = 0', '(st as Tok) !== Tok.tkC'],
		[
			'a line left early',
			'If st <> tkA Then Exit Sub\nNx\nIf st = tkB Then n = 0',
			'(st as Tok) === Tok.tkB',
		],
		[
			'the lines after a loop',
			'Do Until st = tkB\nNx\nLoop\nNx\nIf st = tkC Then n = 0',
			'(st as Tok) === Tok.tkC',
		],
		[
			'a Case',
			'Select Case st\nCase tkA\nNx\nIf st = tkB Then n = 0\nEnd Select',
			'(st as Tok) === Tok.tkB',
		],
	])('tells the type after %s', (_, body, expected) => {
		expect(told(body)).toEqual([expected]);
	});

	it.each([
		['nothing was compared', 'Nx\nIf st = tkB Then n = 0'],
		['the same value is asked for', 'If st = tkA Then\nNx\nIf st = tkA Then n = 0\nEnd If'],
		['both ways join again', 'If st = tkA Then\nNx\nEnd If\nIf st = tkB Then n = 0'],
		['the loop changes it', 'st = tkA\nDo While n < 3\nIf st = tkB Then n = 9\nst = tkB\nLoop'],
		['a number was given', 'n = 1\nNx\nIf n = 2 Then n = 0'],
	])('tells nothing where %s', (_, body) => {
		expect(told(body)).toEqual([]);
	});
});
