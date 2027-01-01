// `text.normalize()`. VBA has no such function, so the letters with accents of the Latin, Greek and
// Cyrillic scripts are written out as a table, each as the letter and the one mark it adds.
import { P, type SupportProcedure } from './support-procedure';

const hex = (c: string): string => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');

/** `mark`, then the letter and the letter with the mark: four hexadecimal digits each. */
function marks(): string[] {
	const byMark = new Map<string, string>();
	const add = (from: number, to: number): void => {
		for (let code = from; code <= to; code++) {
			const whole = String.fromCharCode(code);
			const apart = whole.normalize('NFD');
			const letter = apart.slice(0, -1).normalize('NFC');
			if (letter.length !== 1 || whole.normalize('NFC') !== whole) continue;
			const mark = apart.slice(-1);
			byMark.set(mark, (byMark.get(mark) ?? '') + hex(letter) + hex(whole));
		}
	};
	add(0xc0, 0x52f);
	add(0x1e00, 0x1eff);
	return [...byMark].map(([mark, letters]) => hex(mark) + letters);
}

/** The table as statements whose lines are short enough for VBA. */
function table(): string {
	const lines: string[] = [];
	let line = '';
	for (const mark of marks()) {
		if (line && line.length + mark.length > 900) {
			lines.push(line);
			line = '';
		}
		line += `${mark} `;
	}
	lines.push(line);
	return lines.map((l) => `\t\ttable = table & "${l}"`).join('\n');
}

export const UNICODE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	StrNormalize: P(
		['MarkOrder'],
		`' Text with each accent apart from its letter (NFD) or in one character with it (NFC), for Latin,
' Greek and Cyrillic letters.
Public Function StrNormalize(ByVal s As String, Optional ByVal form As String = "NFC") As String
	Static apart As Object, whole As Object
	Dim table As String, group As Variant, letters As String, c As String, mark As String
	Dim i As Long, j As Long, start As Long, last As Long, order As Long, text As String
	If form <> "NFC" And form <> "NFD" Then Err.Raise 5, , "The normalization form should be NFC or NFD."
	If apart Is Nothing Then
		Set apart = CreateObject("Scripting.Dictionary")
		Set whole = CreateObject("Scripting.Dictionary")
${table()}
		For Each group In Split(Trim$(table), " ")
			mark = ChrW$(CLng("&H" & Left$(group, 4)))
			For i = 5 To Len(group) Step 8
				c = ChrW$(CLng("&H" & Mid$(group, i, 4))) & mark
				apart(ChrW$(CLng("&H" & Mid$(group, i + 4, 4)))) = c
				whole(c) = ChrW$(CLng("&H" & Mid$(group, i + 4, 4)))
			Next
		Next
	End If
	' Take the letters apart, each mark behind those that stand nearer to the letter.
	For i = 1 To Len(s)
		letters = Mid$(s, i, 1)
		Do While apart.Exists(Left$(letters, 1))
			letters = apart(Left$(letters, 1)) & Mid$(letters, 2)
		Loop
		For j = 1 To Len(letters)
			c = Mid$(letters, j, 1)
			order = MarkOrder(c)
			start = Len(text)
			If order > 0 Then
				Do While start > 0
					If MarkOrder(Mid$(text, start, 1)) <= order Then Exit Do
					start = start - 1
				Loop
			End If
			text = Left$(text, start) & c & Mid$(text, start + 1)
		Next
	Next
	If form = "NFD" Then
		StrNormalize = text
		Exit Function
	End If
	letters = text
	text = ""
	start = 0
	For i = 1 To Len(letters)
		c = Mid$(letters, i, 1)
		order = MarkOrder(c)
		If order = 0 Then
			text = text & c
			start = Len(text)
			last = 0
		ElseIf start > 0 And last < order And whole.Exists(Mid$(text, IIf(start > 0, start, 1), 1) & c) Then
			Mid$(text, start, 1) = whole(Mid$(text, start, 1) & c)
		Else
			text = text & c
			last = order
		End If
	Next
	StrNormalize = text
End Function`,
	),
	Unescape: P(
		[],
		`' Text with characters that a module cannot hold, each written as \\u and its four digits.
Public Function Unescape(ByVal s As String) As String
	Dim i As Long, p As Long
	p = InStr(s, "\\")
	Do While p > 0
		If Mid$(s, p + 1, 1) = "u" Then
			Unescape = Unescape & Mid$(s, i + 1, p - i - 1) & ChrW$(CLng("&H" & Mid$(s, p + 2, 4)))
			i = p + 5
		Else
			Unescape = Unescape & Mid$(s, i + 1, p - i)
			i = p + 1
		End If
		p = InStr(i + 1, s, "\\")
	Loop
	Unescape = Unescape & Mid$(s, i + 1)
End Function`,
	),
	MarkOrder: P(
		[],
		`' Where an accent stands among those of a letter; 0 for what is no accent.
Private Function MarkOrder(ByVal c As String) As Long
	Select Case AscW(c)
		Case &H334 To &H338: MarkOrder = 1
		Case &H321, &H322, &H327, &H328: MarkOrder = 202
		Case &H31B: MarkOrder = 216
		Case &H316 To &H319, &H31C To &H320, &H323 To &H326, &H329 To &H333, &H339 To &H33C, &H347 To &H349, &H34D, &H34E, &H353 To &H356
			MarkOrder = 220
		Case &H345: MarkOrder = 240
		Case &H300 To &H314, &H33D To &H344, &H346, &H34A To &H34C, &H350 To &H352, &H357, &H35B: MarkOrder = 230
	End Select
End Function`,
	),
};
