import { expect, it } from 'vitest';
import { check } from './test-support/check-dispatch';
import { StrConv } from '../helpers/index';

it('keeps the explicit code page local to each StrConv in all back ends', async () => {
	const code = await check(
		`Option Explicit
Sub Main()
    Dim a As String, b As String, c As String
    a = StrConv(ChrW(1040), vbFromUnicode, 1049)
    b = StrConv(ChrW(260), vbFromUnicode, 1045)
    c = StrConv(ChrW(192), vbFromUnicode, 1033)
    Debug.Print AscB(a) & ":" & AscB(b) & ":" & AscB(c)
    Debug.Print AscW(StrConv(a, vbUnicode, 1049)) & ":" & AscW(StrConv(b, vbUnicode, 1045)) & ":" & AscW(StrConv(c, vbUnicode, 1033))
    Debug.Print AscW(StrConv(ChrB(192), vbUnicode, 1049)) & ":" & AscW(StrConv(ChrB(192), vbUnicode))
End Sub`,
		{},
		['192:165:192', '1040:260:192', '1040:192'],
	);
	expect(code).toContain('StrConv(ChrW(1040), vbFromUnicode, 1049)');
	expect(code).toContain('StrConv(ChrB(192), vbUnicode)');
});

it('accepts an optional locale identifier on the translated helper', () => {
	expect(StrConv('abc', 1)).toBe('ABC');
	expect(StrConv('abc', 1, 1033)).toBe('ABC');
});

it('places LocaleID by name for Japanese width, kana and byte conversions', async () => {
	const code = await check(
		`Option Explicit
Sub Main()
    Dim word As String, encoded As String
    word = "abC 12!ｶﾞﾊﾟカタあａｂＣ"
    Debug.Print StrConv(word, vbWide, LocaleID:=1041)
    Debug.Print StrConv(LocaleID:=1041, String:=word, Conversion:=vbNarrow)
    Debug.Print VBA.StrConv(word, vbWide Or vbHiragana, LocaleID:=1041)
    encoded = StrConv(word, vbFromUnicode, LocaleID:=1041)
    Debug.Print StrConv(encoded, vbUnicode, 1041)
End Sub`,
		{},
		[
			'ａｂＣ　１２！ガパカタあａｂＣ',
			'abC 12!ｶﾞﾊﾟｶﾀあabC',
			'ａｂＣ　１２！がぱかたあａｂＣ',
			'abC 12!ｶﾞﾊﾟカタあａｂＣ',
		],
	);
	expect(code).toContain('LocaleID:=1041');
});
