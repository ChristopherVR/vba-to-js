// The support module's promises: each a Dictionary with its state, its value and what waits for it
// in the queue of support-jobs.ts. Nothing runs by itself: an `await` takes jobs until its promise is
// settled.
import { P, type SupportProcedure } from './support-procedure';

export const PROMISE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	PromiseMake: P(
		[],
		`' A promise that nothing has settled: state 0, then 1 (fulfilled) or 2 (rejected).
Public Function PromiseMake() As Object
	Dim p As Object
	Set p = CreateObject("Scripting.Dictionary")
	p("[[PromiseState]]") = 0
	p("value") = Empty
	p("locked") = False
	p("handled") = False
	Set p("reactions") = New Collection
	Set PromiseMake = p
End Function`,
	),
	IsPromise: P(
		[],
		`' Whether a value is one of these promises.
Public Function IsPromise(ByVal value As Variant) As Boolean
	If Not IsObject(value) Then Exit Function
	If TypeName(value) = "Dictionary" Then IsPromise = value.Exists("[[PromiseState]]")
End Function`,
	),
	PromiseSettle: P(
		['JobsAdd', 'JobsStart'],
		`' Gives a promise its state and value, and queues what waits for it.
Public Sub PromiseSettle(ByVal p As Object, ByVal state As Long, ByVal value As Variant)
	Dim reaction As Variant
	If p("[[PromiseState]]") <> 0 Then Exit Sub
	p("locked") = True
	p("[[PromiseState]]") = state
	If IsObject(value) Then Set p("value") = value Else p("value") = value
	For Each reaction In p("reactions")
		JobsAdd Array("react", p, reaction)
	Next
	Set p("reactions") = New Collection
	If state = 2 And Not p("handled") Then
		If rejectedPromises Is Nothing Then JobsStart
		rejectedPromises.Add p
	End If
End Sub`,
	),
	PromiseResolve: P(
		['PromiseSettle', 'IsPromise', 'JobsAdd'],
		`' resolve(value): a promise given as the value is waited for.
Public Sub PromiseResolve(ByVal p As Object, Optional ByVal value As Variant)
	If p("locked") Then Exit Sub
	p("locked") = True
	If IsMissing(value) And TypeName(value) = "Error" Then
		PromiseSettle p, 1, Empty
	ElseIf Not IsPromise(value) Then
		PromiseSettle p, 1, value
	ElseIf value Is p Then
		PromiseSettle p, 2, "Chaining cycle detected for promise #<Promise>"
	Else
		JobsAdd Array("adopt", p, value)
	End If
End Sub`,
	),
	PromiseReject: P(
		['PromiseSettle'],
		`' reject(reason).
Public Sub PromiseReject(ByVal p As Object, Optional ByVal reason As Variant)
	If p("locked") Then Exit Sub
	If IsMissing(reason) And TypeName(reason) = "Error" Then reason = Empty
	PromiseSettle p, 2, reason
End Sub`,
	),
	PromiseOf: P(
		['PromiseMake', 'PromiseResolve', 'IsPromise'],
		`' Promise.resolve(value): the value itself when it is a promise.
Public Function PromiseOf(Optional ByVal value As Variant) As Object
	If IsMissing(value) And TypeName(value) = "Error" Then value = Empty
	If IsPromise(value) Then
		Set PromiseOf = value
	Else
		Set PromiseOf = PromiseMake()
		PromiseResolve PromiseOf, value
	End If
End Function`,
	),
	PromiseRejected: P(
		['PromiseMake', 'PromiseReject'],
		`' Promise.reject(reason).
Public Function PromiseRejected(Optional ByVal reason As Variant) As Object
	Dim p As Object
	Set p = PromiseMake()
	PromiseReject p, reason
	Set PromiseRejected = p
End Function`,
	),
	PromiseReact: P(
		['JobsAdd'],
		`' Queues a reaction to a promise, now or when it is settled.
Public Sub PromiseReact(ByVal p As Object, ByVal reaction As Variant)
	p("handled") = True
	If p("[[PromiseState]]") = 0 Then p("reactions").Add reaction Else JobsAdd Array("react", p, reaction)
End Sub`,
	),
	PromiseReaction: P(
		['PromiseSettle', 'PromiseCall', 'PromiseFinally', 'PromiseJoined'],
		`' Runs a reaction to a settled promise.
Public Sub PromiseReaction(ByVal p As Object, ByVal reaction As Variant)
	Dim state As Long
	state = p("[[PromiseState]]")
	Select Case reaction(0)
		Case "then"
			If reaction(state) Is Nothing Then
				PromiseSettle reaction(3), state, p("value")
			Else
				PromiseCall reaction(3), reaction(state), p("value")
			End If
		Case "await"
			reaction(1)("done") = True
		Case "pass"
			PromiseSettle reaction(1), state, p("value")
		Case "finally"
			PromiseFinally reaction(2), reaction(1), state, p("value")
		Case "keep"
			If state = 1 Then
				PromiseSettle reaction(1), reaction(2), reaction(3)
			Else
				PromiseSettle reaction(1), 2, p("value")
			End If
		Case "join"
			PromiseJoined reaction(1), reaction(2), state, p("value")
	End Select
End Sub`,
	),
	PromiseCall: P(
		['LetAny', 'PromiseResolve', 'PromiseReject', 'ReasonOf'],
		`' Settles a promise with what f gives for a value; f gives the promise itself while it goes on.
Public Sub PromiseCall(ByVal p As Object, ByVal f As Object, ByVal value As Variant)
	Dim result As Variant, reason As Variant
	On Error GoTo Failed
	LetAny result, f.Apply(value)
	On Error GoTo 0
	If IsObject(result) Then
		If result Is p Then Exit Sub
	End If
	PromiseResolve p, result
	Exit Sub
Failed:
	LetAny reason, ReasonOf(Err.Number, Err.Source, Err.Description)
	Resume Rejected
Rejected:
	On Error GoTo 0
	PromiseReject p, reason
End Sub`,
	),
	PromiseNew: P(
		['PromiseMake', 'PromiseReject', 'ReasonOf', 'LetAny'],
		`' new Promise(executor): run gets the promise and settles it.
Public Function PromiseNew(ByVal run As Object) As Object
	Dim p As Object, reason As Variant
	Set p = PromiseMake()
	Set PromiseNew = p
	On Error GoTo Failed
	run.Apply p
	Exit Function
Failed:
	LetAny reason, ReasonOf(Err.Number, Err.Source, Err.Description)
	Resume Rejected
Rejected:
	On Error GoTo 0
	PromiseReject p, reason
End Function`,
	),
	PromiseStart: P(
		['PromiseMake', 'PromiseCall'],
		`' Starts an async function: run gets the promise that its result settles.
Public Function PromiseStart(ByVal run As Object) As Object
	Dim p As Object
	Set p = PromiseMake()
	PromiseCall p, run, p
	Set PromiseStart = p
End Function`,
	),
	PromiseContinue: P(
		['PromiseReact', 'PromiseOf'],
		`' The rest of an async function after an await: onValue goes on with the value awaited, onError
' with what it was rejected with; p is the promise of the function.
Public Function PromiseContinue(ByVal p As Object, ByVal awaited As Variant, Optional ByVal onValue As Object = Nothing, Optional ByVal onError As Object = Nothing) As Object
	PromiseReact PromiseOf(awaited), Array("then", onValue, onError, p)
	Set PromiseContinue = p
End Function`,
	),
	PromiseThen: P(
		['PromiseMake', 'PromiseReact', 'PromiseOf'],
		`' p.then(onValue, onError) and p.catch(onError).
Public Function PromiseThen(ByVal p As Variant, Optional ByVal onValue As Object = Nothing, Optional ByVal onError As Object = Nothing) As Object
	Dim after As Object
	Set after = PromiseMake()
	PromiseReact PromiseOf(p), Array("then", onValue, onError, after)
	Set PromiseThen = after
End Function`,
	),
	PromiseLast: P(
		['PromiseMake', 'PromiseReact', 'PromiseOf'],
		`' p.finally(f).
Public Function PromiseLast(ByVal p As Variant, ByVal f As Object) As Object
	Dim after As Object
	Set after = PromiseMake()
	PromiseReact PromiseOf(p), Array("finally", f, after)
	Set PromiseLast = after
End Function`,
	),
	PromiseFinally: P(
		[
			'LetAny',
			'PromiseMake',
			'PromiseOf',
			'PromiseReact',
			'PromiseResolve',
			'PromiseReject',
			'ReasonOf',
		],
		`' Runs the function of p.finally(f), then settles its promise as p was.
Public Sub PromiseFinally(ByVal after As Object, ByVal f As Object, ByVal state As Long, ByVal value As Variant)
	Dim result As Variant, reason As Variant, kept As Object
	On Error GoTo Failed
	LetAny result, f.Apply()
	On Error GoTo 0
	Set kept = PromiseMake()
	PromiseReact PromiseOf(result), Array("keep", kept, state, value)
	PromiseResolve after, kept
	Exit Sub
Failed:
	LetAny reason, ReasonOf(Err.Number, Err.Source, Err.Description)
	Resume Rejected
Rejected:
	On Error GoTo 0
	PromiseReject after, reason
End Sub`,
	),
	ReasonOf: P(
		[],
		`' What a promise is rejected with for an error: its message, or the value thrown.
Private Function ReasonOf(ByVal number As Long, ByVal source As String, ByVal description As String) As Variant
	Dim given As Variant
	ReasonOf = description
End Function`,
	),
	RaiseReason: P(
		['ErrorText'],
		`' Raises what a promise was rejected with, for the await that waits for it.
Private Sub RaiseReason(ByVal reason As Variant)
	Err.Raise vbObjectError + 513, , ErrorText(reason)
End Sub`,
	),
	PromiseAwait: P(
		['PromiseOf', 'PromiseReact', 'JobsStep', 'ToText', 'RaiseReason'],
		`' await value: runs what waits until the promise is settled; its value, or its reason as an error.
Public Function PromiseAwait(Optional ByVal value As Variant) As Variant
	Dim p As Object, mark As Object
	Set p = PromiseOf(value)
	Set mark = CreateObject("Scripting.Dictionary")
	PromiseReact p, Array("await", mark)
	Do Until mark.Exists("done")
		If Not JobsStep() Then Err.Raise vbObjectError + 513, , "This await never ends: nothing is left that could settle its promise"
	Loop
	If p("[[PromiseState]]") = 2 Then RaiseReason p("value")
	If IsObject(p("value")) Then Set PromiseAwait = p("value") Else PromiseAwait = p("value")
End Function`,
	),
	PromiseReturn: P(
		['PromiseAwait', 'LetAny'],
		`' return promise in an async function, which waits for it.
Public Function PromiseReturn(ByVal value As Variant) As Variant
	Dim result As Variant
	PromiseAwait
	LetAny result, PromiseAwait(value)
	If IsObject(result) Then Set PromiseReturn = result Else PromiseReturn = result
End Function`,
	),
	PromiseJoin: P(
		['AllRejected', 'PromiseMake', 'PromiseOf', 'PromiseReact', 'PromiseResolve', 'PromiseReject'],
		`' Promise.all, race, any and allSettled of an array, as how says.
Public Function PromiseJoin(ByVal items As Variant, ByVal how As String) As Object
	Dim out As Object, group As Object, item As Variant, count As Long
	Set out = PromiseMake()
	Set group = CreateObject("Scripting.Dictionary")
	If IsObject(items) Then items = items.Keys
	group("how") = how
	Set group("promise") = out
	group("count") = UBound(items) - LBound(items) + 1
	group("left") = group("count")
	If group("count") = 0 Then
		If how = "all" Or how = "allSettled" Then PromiseResolve out, Array()
		If how = "any" Then PromiseReject out, AllRejected(Array())
	End If
	For Each item In items
		PromiseReact PromiseOf(item), Array("join", group, count)
		count = count + 1
	Next
	Set PromiseJoin = out
End Function`,
	),
	AllRejected: P(
		['ReasonOf'],
		`' What Promise.any is rejected with when every promise is.
Private Function AllRejected(ByVal errors As Variant) As Variant
	AllRejected = ReasonOf(0, "", "All promises were rejected")
End Function`,
	),
	PromiseJoined: P(
		['AllRejected', 'NewObject', 'PromiseResolve', 'PromiseReject'],
		`' One promise of a PromiseJoin is settled.
Public Sub PromiseJoined(ByVal group As Object, ByVal index As Long, ByVal state As Long, ByVal value As Variant)
	Dim all() As Variant, i As Long
	Select Case group("how")
		Case "race"
			If state = 1 Then PromiseResolve group("promise"), value Else PromiseReject group("promise"), value
			Exit Sub
		Case "any"
			If state = 1 Then PromiseResolve group("promise"), value
			If IsObject(value) Then Set group(index) = value Else group(index) = value
		Case "all"
			If state = 2 Then PromiseReject group("promise"), value
			If IsObject(value) Then Set group(index) = value Else group(index) = value
			If state = 2 Then Exit Sub
		Case Else
			If state = 1 Then
				Set group(index) = NewObject("status", "fulfilled", "value", value)
			Else
				Set group(index) = NewObject("status", "rejected", "reason", value)
			End If
	End Select
	If group("how") = "any" And state = 1 Then Exit Sub
	group("left") = group("left") - 1
	If group("left") > 0 Then Exit Sub
	ReDim all(0 To group("count") - 1)
	For i = 0 To UBound(all)
		If IsObject(group(i)) Then Set all(i) = group(i) Else all(i) = group(i)
	Next
	If group("how") = "any" Then PromiseReject group("promise"), AllRejected(all) Else PromiseResolve group("promise"), all
End Sub`,
	),
};

/** `AllRejected`, where the error is an object: an AggregateError when the program has those. */
export const allRejected = (cls: string, hasErrors: boolean): SupportProcedure =>
	P(
		[],
		`' What Promise.any is rejected with when every promise is.
Private Function AllRejected(ByVal errors As Variant) As Variant
	Dim made As ${cls}
	Set made = New ${cls}
	made.message = "All promises were rejected"${hasErrors ? '\n\tmade.errors = errors' : ''}
	Set AllRejected = made
End Function`,
	);

/** `ReasonOf` in a program that has errors as objects of the class `cls`. */
export const reasonAsObject = (cls: string, hasKinds: boolean): SupportProcedure =>
	P(
		hasKinds ? ['CaughtError'] : [],
		`' What a promise is rejected with for an error: the value thrown, or an object with its message.
Private Function ReasonOf(ByVal number As Long, ByVal source As String, ByVal description As String) As Variant
${hasKinds ? '	Dim given As Variant\n\tSet ReasonOf = CaughtError(number, description)' : `	Dim given As Variant, made As ${cls}\n\tSet made = New ${cls}\n\tmade.message = description\n\tSet ReasonOf = made`}
End Function`,
	);
