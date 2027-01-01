// The support module's procedures for Dates. A VBA Date has no zone: the time of the PC stands for
// universal time, so the moment of a Date, its ISO text and the text it is read from agree with each
// other, as they do in TypeScript on a machine whose zone is UTC. The first day VBA knows
// (1 January 100) stands for an invalid Date, whose time is Null as NaN is.
import { JSON_PROCEDURES } from './support-json';
import { P, type SupportProcedure } from './support-procedure';
import { VALUE_PROCEDURES } from './support-values';

export const DATE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	DateMs: P(
		[],
		`' The milliseconds from 1970 to a date (d.getTime()); Null for an invalid one.
Public Function DateMs(ByVal value As Date) As Variant
	Dim days As Double
	days = CDbl(value)
	If days = -657434 Then
		DateMs = Null
	Else
		DateMs = (Fix(days) - 25569) * 86400000# + Round(Abs(days - Fix(days)) * 86400000#)
	End If
End Function`,
	),
	MomentOr: P(
		['DateMs'],
		`' The milliseconds of a date, and any other value as it is.
Public Function MomentOr(ByVal value As Variant) As Variant
	If VarType(value) = vbDate Then MomentOr = DateMs(value) Else MomentOr = value
End Function`,
	),
	DateFromMs: P(
		[],
		`' The date a number of milliseconds after 1970 (new Date(ms)). VBA has the years 100 to 9999.
Public Function DateFromMs(ByVal ms As Variant) As Date
	Dim days As Double, rest As Double, seconds As Long, part As Double
	DateFromMs = CDate(-657434)
	If IsNull(ms) Then Exit Function
	ms = Fix(CDbl(ms))
	days = Int(ms / 86400000#)
	If days < -683002 Or days > 2932896 Then Exit Function
	rest = ms - days * 86400000#
	seconds = Int(rest / 1000)
	part = CDbl(TimeSerial(seconds \\ 3600, (seconds \\ 60) Mod 60, seconds Mod 60)) + (rest - seconds * 1000#) / 86400000#
	days = days + 25569
	If days < 0 Then DateFromMs = CDate(days - part) Else DateFromMs = CDate(days + part)
End Function`,
	),
	TimeOf: P(
		[],
		`' The milliseconds from 1970 to a year, month (from 0), day and time, any of which may run over
' (Date.UTC(...)).
Public Function TimeOf(ByVal y As Double, ByVal m As Double, Optional ByVal d As Double = 1, Optional ByVal h As Double = 0, Optional ByVal min As Double = 0, Optional ByVal s As Double = 0, Optional ByVal ms As Double = 0) As Variant
	If y >= 0 And y <= 99 Then y = y + 1900
	y = y + Int(m / 12)
	m = m - Int(m / 12) * 12
	TimeOf = Null
	If y < 100 Or y > 9999 Then Exit Function
	TimeOf = (CDbl(DateSerial(y, m + 1, 1)) - 25569 + d - 1) * 86400000# + h * 3600000# + min * 60000# + s * 1000# + ms
End Function`,
	),
	WholeSecond: P(
		['DateMs', 'DateFromMs'],
		`' A date without its milliseconds: Hour, Second and the like round to the nearest second.
Public Function WholeSecond(ByVal value As Date) As Date
	WholeSecond = DateFromMs(Int(DateMs(value) / 1000) * 1000)
End Function`,
	),
	DateWith: P(
		['DateMs', 'DateFromMs', 'TimeOf', 'WholeSecond'],
		`' A date with other values from a field on (d.setHours(9, 30) is DateWith(d, "hour", 9, 30)).
Public Function DateWith(ByVal value As Date, ByVal field As String, ParamArray values() As Variant) As Date
	Dim part As Variant, at As Long, i As Long, ms As Variant
	ms = DateMs(value)
	DateWith = value
	If IsNull(ms) Then Exit Function
	value = WholeSecond(value)
	part = Array(Year(value), Month(value) - 1, Day(value), Hour(value), Minute(value), Second(value), ms - Int(ms / 1000) * 1000)
	Select Case field
		Case "month": at = 1
		Case "day": at = 2
		Case "hour": at = 3
		Case "minute": at = 4
		Case "second": at = 5
		Case "ms": at = 6
	End Select
	For i = 0 To UBound(values)
		part(at + i) = values(i)
	Next
	DateWith = DateFromMs(TimeOf(part(0), part(1), part(2), part(3), part(4), part(5), part(6)))
End Function`,
	),
	NowMs: P(
		[],
		`' The milliseconds from 1970 to this moment (Date.now()).
Public Function NowMs() As Double
	Dim today As Date, seconds As Double
	Do
		today = VBA.Date
		seconds = Timer
	Loop Until today = VBA.Date
	NowMs = (CDbl(today) - 25569) * 86400000# + Int(seconds * 1000)
End Function`,
	),
	IsoText: P(
		['DateMs', 'WholeSecond'],
		`' A date as text for data: 2024-03-05T14:30:00.000Z (d.toISOString()).
Public Function IsoText(ByVal value As Date) As String
	Dim ms As Variant
	ms = DateMs(value)
	If IsNull(ms) Then Err.Raise 5, , "Invalid time value"
	value = WholeSecond(value)
	IsoText = Format$(Year(value), "0000") & "-" & Format$(Month(value), "00") & "-" & Format$(Day(value), "00")
	IsoText = IsoText & "T" & Format$(Hour(value), "00") & ":" & Format$(Minute(value), "00") & ":" & Format$(Second(value), "00")
	IsoText = IsoText & "." & Format$(ms - Int(ms / 1000) * 1000, "000") & "Z"
End Function`,
	),
	ToDate: P(
		['DateFromMs', 'ParseDate', 'NumberOrNull'],
		`' new Date(value) of a date, text or a number of milliseconds.
Public Function ToDate(ByVal value As Variant) As Date
	If VarType(value) = vbDate Then
		ToDate = value
	ElseIf VarType(value) = vbString Then
		ToDate = ParseDate(value)
	ElseIf IsEmpty(value) Then
		ToDate = DateFromMs(Null)
	ElseIf IsNull(value) Then
		ToDate = DateFromMs(0)
	Else
		ToDate = DateFromMs(NumberOrNull(value))
	End If
End Function`,
	),
	ParseDate: P(
		['DateFromMs', 'TimeOf', 'ClockMs'],
		`' A date read from text as TypeScript reads it: 2024-03-05, with a time (T14:30:00.5) and a zone
' (Z, +02:00), 3/5/2024 or March 5, 2024. Other text gives an invalid date.
Public Function ParseDate(ByVal text As String) As Date
	Dim word As Variant, y As Long, m As Long, d As Long, at As Long, clock As String, ms As Variant
	ParseDate = DateFromMs(Null)
	text = Trim$(text)
	If text Like "####" Then text = text & "-01-01"
	If text Like "####-##" Then text = text & "-01"
	If text Like "####-##-##*" Then
		y = CLng(Left$(text, 4))
		m = CLng(Mid$(text, 6, 2))
		d = CLng(Mid$(text, 9, 2))
		clock = Mid$(text, 11)
		If Len(clock) > 0 And Not clock Like "[Tt ]?*" Then Exit Function
		clock = Mid$(clock, 2)
	Else
		For Each word In Split(Replace(text, ",", " "), " ")
			at = 0
			If word Like "[A-Za-z][A-Za-z][A-Za-z]*" Then at = InStr("janfebmaraprmayjunjulaugsepoctnovdec", LCase$(Left$(word, 3)))
			If Len(word) = 0 Then
			ElseIf word Like "*:*" Then
				clock = word
			ElseIf word Like "#*[/-]#*[/-]#*" Then
				word = Split(Replace(word, "-", "/"), "/")
				If UBound(word) <> 2 Then Exit Function
				at = IIf(Len(word(0)) = 4, 0, 2)
				If Not (IsNumeric(word(0)) And IsNumeric(word(1)) And word(at) Like "####") Then Exit Function
				y = CLng(word(at))
				m = CLng(word(IIf(at = 0, 1, 0)))
				d = CLng(Val(word(IIf(at = 0, 2, 1))))
			ElseIf at Mod 3 = 1 And m = 0 Then
				m = at \\ 3 + 1
			ElseIf word Like "####" And y = 0 Then
				y = CLng(word)
			ElseIf (word Like "#" Or word Like "##") And d = 0 Then
				d = CLng(word)
			ElseIf (LCase$(word) = "am" Or LCase$(word) = "pm") And clock Like "#*:##*" Then
				at = CLng(Val(clock)) Mod 12 + IIf(LCase$(word) = "pm", 12, 0)
				clock = Format$(at, "00") & Mid$(clock, InStr(clock, ":"))
			ElseIf LCase$(word) = "gmt" Or LCase$(word) = "utc" Or LCase$(word) = "z" Then
			ElseIf InStr("sunmontuewedthufrisat", LCase$(Left$(word, 3))) Mod 3 <> 1 Then
				Exit Function
			End If
		Next
	End If
	If m < 1 Or m > 12 Or d < 1 Or d > 31 Or y < 100 Then Exit Function
	ms = ClockMs(clock)
	If Not IsNull(ms) Then ParseDate = DateFromMs(TimeOf(y, m - 1, d) + ms)
End Function`,
	),
	ClockMs: P(
		[],
		`' The milliseconds of a time such as 14:30:00.5+02:00 in universal time, or Null for other text.
Public Function ClockMs(ByVal text As String) As Variant
	Dim part As Variant, zone As Double, i As Long
	ClockMs = 0
	If Len(text) = 0 Then Exit Function
	ClockMs = Null
	If Right$(text, 1) = "Z" Or Right$(text, 1) = "z" Then text = Left$(text, Len(text) - 1)
	If text Like "*[+-]##:##" Then text = Left$(text, Len(text) - 3) & Right$(text, 2)
	If text Like "*[+-]####" Then
		zone = CLng(Mid$(text, Len(text) - 3, 2)) * 60 + CLng(Right$(text, 2))
		If Mid$(text, Len(text) - 4, 1) = "-" Then zone = -zone
		text = Left$(text, Len(text) - 5)
	End If
	part = Split(text, ":")
	If UBound(part) < 1 Or UBound(part) > 2 Then Exit Function
	For i = 0 To UBound(part)
		If Not (part(i) Like "#" Or part(i) Like "##" Or (i = 2 And part(i) Like "##.#*")) Then Exit Function
	Next
	If CLng(part(0)) > 24 Or CLng(part(1)) > 59 Then Exit Function
	If UBound(part) = 2 Then i = Int(Val(part(2))) Else i = 0
	If i > 59 Or (CLng(part(0)) = 24 And (CLng(part(1)) > 0 Or i > 0)) Then Exit Function
	ClockMs = (CLng(part(0)) * 60# + CLng(part(1)) - zone) * 60000#
	If UBound(part) = 2 Then ClockMs = ClockMs + Int(Val(part(2)) * 1000 + 0.0001)
End Function`,
	),
};

const BRANCH = '\tElseIf VarType(value) = vbBoolean Then';
const IS_DATE = '\tElseIf VarType(value) = vbDate Then';
const NO_TEXT = [
	IS_DATE,
	'\t\tErr.Raise 5, , "A Date has no text of its own here: write it with toLocaleString or its fields"',
];

const { ToText, JsonText } = { ...VALUE_PROCEDURES, ...JSON_PROCEDURES } as {
	ToText: SupportProcedure;
	JsonText: SupportProcedure;
};

/** `ToText` and `JsonText` as they are written once a program makes a Date. */
export const FOR_DATES: Readonly<Record<string, SupportProcedure>> = {
	ToText: { ...ToText, lines: ToText.lines.flatMap((l) => (l === BRANCH ? [...NO_TEXT, l] : [l])) },
	JsonText: {
		...JsonText,
		uses: [...JsonText.uses, 'IsoText'],
		lines: JsonText.lines.map((l, i, all) =>
			all[i - 1] === IS_DATE ? '\t\tJsonText = JsonQuote(IsoText(value))' : l,
		),
	},
};
