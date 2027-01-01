// The support module's `localeCompare`: each text gets a key whose characters sort as its letters do
// in most languages (punctuation, digits, letters), then its accents, then its capitals.
import { P, type SupportProcedure } from './support-procedure';

/** Punctuation and signs in their order, by code; the whitespace stands in front of them. */
const SIGNS =
	'0009 000A 000B 000C 000D 0020 005F 002D 2010 2013 2014 002C 003B 003A 0021 00A1 003F 00BF 002E 2026 ' +
	'00B7 0027 2018 2019 201A 2039 203A 0022 201C 201D 201E 00AB 00BB 0028 0029 005B 005D 007B 007D 00A7 ' +
	'00B6 0040 002A 002F 005C 0026 0023 0025 2030 2020 2021 2022 2032 2033 0060 00B4 005E 00AF 00A8 00B8 ' +
	'00B0 00A9 00AE 2190 2192 2191 2193 002B 00B1 00F7 00D7 003C 003D 2260 003E 00AC 007C 00A6 007E 2212 ' +
	'221E 2248 2264 2265 00A4 00A2 0024 00A3 00A5 20AC 2116 2122';

/** The accents in their order, as far as it is not that of their codes. */
const MARKS = '0301 0300 0306 0302 030C 030A 0308 030B 0303 0307 0338 0327 0328 0304';

/** Letters that are others with something added: those, and the accent that stands for it. */
const LETTERS =
	'00E6ae0336 0153oe0336 00DFss0336 00F8o_0338 0142l_0335 0111d_0335 00F0d_0337 0127h_0335';

/** Letters of their own, and the one each stands behind. */
const BEHIND = '0131i 014Bn 00FEz 0259e 0192f 0167t';

export const COLLATION_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	LocaleCompare: P(
		['CollationKey'],
		`' Which of two texts stands first: -1, 0 or 1. Level 1 looks at the letters only, 2 at the accents
' too, 3 at everything and 4 at letters and capitals.
Public Function LocaleCompare(ByVal a As String, ByVal b As String, Optional ByVal level As Long = 3, Optional ByVal numbers As Boolean = False, Optional ByVal capitalsFirst As Boolean = False) As Long
	Static keys As Object
	Dim parts(1 To 2) As Variant, s As String, key As String, i As Long
	If StrComp(a, b, vbBinaryCompare) = 0 Then Exit Function
	If keys Is Nothing Then Set keys = CreateObject("Scripting.Dictionary")
	If keys.Count > 20000 Then keys.RemoveAll
	For i = 1 To 2
		s = IIf(i = 1, a, b)
		key = IIf(numbers, "n", "t") & IIf(capitalsFirst, "c", "s") & s
		If Not keys.Exists(key) Then keys.Add key, CollationKey(s, numbers, capitalsFirst)
		parts(i) = keys(key)
	Next
	LocaleCompare = StrComp(parts(1)(0), parts(2)(0), vbBinaryCompare)
	If LocaleCompare = 0 And (level = 2 Or level = 3) Then LocaleCompare = StrComp(parts(1)(1), parts(2)(1), vbBinaryCompare)
	If LocaleCompare = 0 And level > 2 Then LocaleCompare = StrComp(parts(1)(2), parts(2)(2), vbBinaryCompare)
End Function`,
	),
	CollationKey: P(
		['StrNormalize'],
		`' The letters, the accents and the capitals of a text, each as a text that sorts by its codes.
Private Function CollationKey(ByVal s As String, ByVal numbers As Boolean, ByVal capitalsFirst As Boolean) As Variant
	Static signs As Object
	Dim item As Variant, c As String, low As String, main As String, marks As String, sizes As String
	Dim code As Long, i As Long, n As Long, size As String, isPlain As Boolean
	If signs Is Nothing Then
		Set signs = CreateObject("Scripting.Dictionary")
		For Each item In Split("${SIGNS.slice(0, 480)}" & _
			"${SIGNS.slice(480)}", " ")
			signs.Add ChrW$(CLng("&H" & item)), ChrW$(20 + signs.Count)
		Next
		signs.Add ChrW$(160), signs(" ")
		For Each item In Split("${MARKS}", " ")
			signs.Add ChrW$(CLng("&H" & item)), ChrW$(10 + n)
			n = n + 1
		Next
		For Each item In Split("${LETTERS}", " ")
			signs.Add ChrW$(CLng("&H" & Left$(item, 4))), Replace(Mid$(item, 5, 2), "_", "") & ChrW$(CLng("&H" & Mid$(item, 7)))
		Next
		For Each item In Split("${BEHIND}", " ")
			signs.Add ChrW$(CLng("&H" & Left$(item, 4))), ChrW$(601 + 10 * (Asc(Mid$(item, 5)) - 97))
		Next
	End If
	isPlain = True
	For i = 1 To Len(s)
		If (AscW(Mid$(s, i, 1)) And &HFFFF&) > 127 Then isPlain = False: Exit For
	Next
	If Not isPlain Then
		s = StrNormalize(s, "NFD")
		' (These two are letters of their own.)
		s = Replace(s, ChrW$(&H438) & ChrW$(&H306), ChrW$(&H439), 1, -1, vbBinaryCompare)
		s = Replace(s, ChrW$(&H418) & ChrW$(&H306), ChrW$(&H419), 1, -1, vbBinaryCompare)
	End If
	i = 1
	Do While i <= Len(s)
		c = Mid$(s, i, 1)
		low = LCase$(c)
		code = AscW(low) And &HFFFF&
		size = ChrW$(IIf((c <> low) Xor capitalsFirst, 2, 1))
		i = i + 1
		If code >= 97 And code <= 122 Then
			main = main & ChrW$(600 + 10 * (code - 97))
			marks = marks & ChrW$(1)
			sizes = sizes & size
		ElseIf code >= 48 And code <= 57 Then
			If numbers Then
				n = i - 1
				Do While i <= Len(s)
					If Not Mid$(s, i, 1) Like "#" Then Exit Do
					i = i + 1
				Loop
				Do While n < i And Mid$(s, n, 1) = "0"
					n = n + 1
				Loop
				main = main & ChrW$(IIf(i - n > 380, 590, 210 + i - n)) & Mid$(s, n, i - n)
			Else
				main = main & ChrW$(200 + code - 48)
			End If
			marks = marks & ChrW$(1)
			sizes = sizes & ChrW$(1)
		ElseIf code >= &H300 And code <= &H36F Then
			If signs.Exists(c) Then marks = marks & signs(c) Else marks = marks & c
		ElseIf signs.Exists(low) Then
			c = signs(low)
			If Len(c) = 1 Then
				main = main & c
				marks = marks & ChrW$(1)
				sizes = sizes & size
			Else
				For n = 1 To Len(c) - 1
					main = main & ChrW$(600 + 10 * (Asc(Mid$(c, n, 1)) - 97))
					marks = marks & ChrW$(1) & IIf(n = 1, Right$(c, 1), "")
					sizes = sizes & size
				Next
			End If
		ElseIf code >= 880 And (code < &H2000& Or code > &H200F&) And code <> &HFEFF& Then
			main = main & ChrW$(code)
			marks = marks & ChrW$(1)
			sizes = sizes & size
		ElseIf code > 160 And code <> 173 And code < 880 Then
			main = main & ChrW$(870) & ChrW$(code)
			marks = marks & ChrW$(1)
			sizes = sizes & size
		End If
	Loop
	CollationKey = Array(main, marks, sizes)
End Function`,
	),
};
