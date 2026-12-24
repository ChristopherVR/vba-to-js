// The support module's part of `fetch`: one request, made and waited for, whose answer is the
// request object itself.
import { P, type SupportProcedure } from './support-procedure';

export const FETCH_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	Fetch: P(
		['FetchHeaders', 'IsNullish'],
		`' fetch(url, { method, headers, body }): sends the request and waits for the answer. As in
' TypeScript, a status such as 404 is no error, and a server that cannot be reached is one.
Public Function Fetch(ByVal url As String, Optional ByVal options As Object = Nothing) As Object
	Dim request As Object, method As String, body As Variant, failed As Boolean
	method = "GET"
	If Not options Is Nothing Then
		If options.Exists("method") Then
			If Not IsNullish(options("method")) Then method = UCase$(options("method"))
		End If
		If options.Exists("body") Then
			If IsObject(options("body")) Then Err.Raise 5, , "The body of a request must be a text"
			body = options("body")
			If Not IsNullish(body) And VarType(body) <> vbString Then Err.Raise 5, , "The body of a request must be a text"
		End If
	End If
	Set request = CreateObject("MSXML2.ServerXMLHTTP.6.0")
	On Error GoTo Unreachable
	request.Open method, url, False
	If VarType(body) = vbString Then request.setRequestHeader "Content-Type", "text/plain;charset=UTF-8"
	If Not options Is Nothing Then
		If options.Exists("headers") Then FetchHeaders request, options("headers")
	End If
	If VarType(body) = vbString Then request.send body Else request.send
	On Error GoTo 0
	Set Fetch = request
	Exit Function
Unreachable:
	failed = True
	Resume Report
Report:
	On Error GoTo 0
	If failed Then Err.Raise vbObjectError + 513, , "fetch failed"
End Function`,
	),
	FetchHeaders: P(
		[],
		`' Sets the headers of a request, from an object or from pairs.
Public Sub FetchHeaders(ByVal request As Object, ByVal headers As Variant)
	Dim key As Variant
	If IsArray(headers) Then
		For Each key In headers
			request.setRequestHeader key(LBound(key)), CStr(key(LBound(key) + 1))
		Next
	ElseIf IsObject(headers) Then
		For Each key In headers.Keys
			request.setRequestHeader key, CStr(headers(key))
		Next
	End If
End Sub`,
	),
	FetchHeader: P(
		[],
		`' response.headers.get(name): the header, or Null.
Public Function FetchHeader(ByVal response As Object, ByVal name As String) As Variant
	Dim line As Variant, colon As Long
	FetchHeader = Null
	For Each line In Split(response.getAllResponseHeaders(), vbCrLf)
		colon = InStr(line, ":")
		If colon > 0 Then
			If LCase$(Left$(line, colon - 1)) = LCase$(name) Then
				If IsNull(FetchHeader) Then
					FetchHeader = Trim$(Mid$(line, colon + 1))
				Else
					FetchHeader = FetchHeader & ", " & Trim$(Mid$(line, colon + 1))
				End If
			End If
		End If
	Next
End Function`,
	),
};
