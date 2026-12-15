// VBA-only exports of a plain Basic module. Keep the argument names so
// the caller can still use named arguments and skip optional positions.
import { P, type SupportProcedure } from './support-procedure';

export const BASIC_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	BasicInStr: P(
		[],
		`Public Function BasicInStr(Optional ByVal Start As Variant, Optional ByVal String1 As Variant, Optional ByVal String2 As Variant, Optional ByVal Compare As Variant) As Variant
	Dim pos As Variant
	If IsMissing(String2) Then
		If IsMissing(Start) Or IsMissing(String1) Then Err.Raise 449
		If Not IsMissing(Compare) Then Err.Raise 5
		pos = VBA.InStr(1, Start, String1, 1)
	Else
		If IsMissing(String1) Then Err.Raise 449
		If IsMissing(Start) Then
			If Not IsMissing(Compare) Then Err.Raise 5
			Start = 1
		End If
		If IsMissing(Compare) Then Compare = 1
		pos = VBA.InStr(Start, String1, String2, Compare)
	End If
	If pos <= 32767 Then pos = CInt(pos)
	BasicInStr = pos
End Function`,
	),
	BasicReplace: P(
		[],
		`Public Function BasicReplace(ByVal Expression As Variant, ByVal Find As Variant, ByVal Replace As Variant, Optional ByVal Start As Variant = 1, Optional ByVal Count As Variant = -1, Optional ByVal Compare As Variant = True) As String
	Dim mode As Long
	If CBool(Compare) Then mode = 1
	BasicReplace = VBA.Replace(Expression, Find, Replace, Start, Count, mode)
End Function`,
	),
	BasicStrComp: P(
		[],
		`Public Function BasicStrComp(ByVal String1 As Variant, ByVal String2 As Variant, Optional ByVal Compare As Variant = 1) As Variant
	Dim mode As Long
	mode = CLng(Compare)
	If mode < 0 Or mode > 1 Then Err.Raise 5
	BasicStrComp = VBA.StrComp(String1, String2, 1 - mode)
End Function`,
	),
	BasicTextStrComp: P(
		['BasicStrComp'],
		`Public Function BasicTextStrComp(ByVal String1 As Variant, ByVal String2 As Variant, Optional ByVal Compare As Variant = 0) As Variant
	BasicTextStrComp = BasicStrComp(String1, String2, Compare)
End Function`,
	),
	BasicDateSerial: P(
		[],
		`Public Function BasicDateSerial(ByVal Year As Variant, ByVal Month As Variant, ByVal Day As Variant) As Date
	Dim y As Integer, m As Integer, d As Integer
	d = CInt(Day)
	m = CInt(Month)
	y = CInt(Year)
	If y < 0 Or y > 9999 Or m < 1 Or m > 12 Or d < 1 Or d > 31 Then Err.Raise 5
	If y < 100 Then y = y + 1900
	BasicDateSerial = VBA.DateSerial(y, m, d)
End Function`,
	),
	BasicCDateFromIso: P(
		['BasicDateSerial'],
		`Public Function BasicCDateFromIso(ByVal [String] As Variant) As Date
	Dim s As String, y As Integer, m As Integer, d As Integer, value As Date
	s = CStr([String])
	If s Like "####-##-##" Then s = VBA.Replace(s, "-", "")
	If Not (s Like "########") Then Err.Raise 5
	y = CInt(Left$(s, 4))
	If y < 100 Then Err.Raise 5
	m = CInt(Mid$(s, 5, 2))
	d = CInt(Right$(s, 2))
	value = BasicDateSerial(y, m, d)
	If Day(value) <> d Then Err.Raise 5
	BasicCDateFromIso = value
End Function`,
	),
	BasicCDateToIso: P(
		[],
		`Public Function BasicCDateToIso(ByVal Number As Variant) As String
	Dim serial As Double, value As Date
	serial = CDbl(Number)
	If serial <= -657435 Or serial >= 2958466 Then Err.Raise 5
	value = CDate(Fix(serial))
	BasicCDateToIso = Right$("000" & Year(value), 4) & Right$("0" & Month(value), 2) & Right$("0" & Day(value), 2)
End Function`,
	),
};
