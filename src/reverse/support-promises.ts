// The support module's promises and timers: a queue of jobs and a list of timers, taken one at a
// time in the order JavaScript's event loop takes them. A promise is a Dictionary with its state,
// its value and what waits for it. Nothing runs by itself: an `await` takes jobs until its promise
// is settled, and the procedure a run starts with takes what is left before it ends.
import { P, type SupportProcedure } from './support-procedure';

const QUEUE = [
	"' The jobs and timers that wait, and the promises rejected before anything handled them.",
	'Private waitingJobs As Collection',
	'Private waitingTimers As Collection',
	'Private rejectedPromises As Collection',
	"' The time of the last timer, in milliseconds since the run began, and when it began.",
	'Private clockTime As Double',
	'Private clockStart As Double',
	'Private lastTimer As Long',
	'Private stoppedTimer As Long',
	'Private isWaiting As Boolean',
];

export const PROMISE_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	JobsStart: P(
		['JobsNow'],
		`' Empties the queue: a run starts without what a stopped one left.
Public Sub JobsStart()
	If isWaiting Then Exit Sub
	Set waitingJobs = New Collection
	Set waitingTimers = New Collection
	Set rejectedPromises = New Collection
	clockTime = 0
	clockStart = JobsNow()
End Sub`,
		QUEUE,
	),
	JobsNow: P(
		[],
		`' The time in milliseconds.
Public Function JobsNow() As Double
	JobsNow = CDbl(Date) * 86400000# + CDbl(Timer) * 1000#
End Function`,
	),
	JobsAdd: P(
		['JobsStart'],
		`' Puts a job at the end of the queue.
Public Sub JobsAdd(ByVal job As Variant)
	If waitingJobs Is Nothing Then JobsStart
	waitingJobs.Add job
End Sub`,
	),
	JobsRun: P(
		['JobsStep'],
		`' Runs the jobs and timers until none is left.
Public Sub JobsRun()
	Do While JobsStep()
	Loop
End Sub`,
	),
	JobsStep: P(
		['JobsStart', 'PromiseReaction', 'PromiseReact', 'TimerStep', 'ToText'],
		`' Runs the next job, or the next timer when no job waits; False when nothing is left.
Public Function JobsStep() As Boolean
	Dim job As Variant, p As Object
	If waitingJobs Is Nothing Then JobsStart
	If waitingJobs.Count > 0 Then
		job = waitingJobs(1)
		waitingJobs.Remove 1
		Select Case job(0)
			Case "call"
				job(1).Apply
			Case "adopt"
				PromiseReact job(2), Array("pass", job(1))
			Case Else
				PromiseReaction job(1), job(2)
		End Select
		JobsStep = True
		Exit Function
	End If
	Do While rejectedPromises.Count > 0
		Set p = rejectedPromises(1)
		rejectedPromises.Remove 1
		If Not p("handled") Then Err.Raise vbObjectError + 513, , ToText(p("value"))
	Loop
	JobsStep = TimerStep()
End Function`,
	),
	TimerStep: P(
		['JobsStart', 'JobsNow', 'CallWith'],
		`' Waits for the timer that is due first and runs it; False when there is none.
Public Function TimerStep() As Boolean
	Dim one As Variant, i As Long, first As Long
	For i = 1 To waitingTimers.Count
		If first = 0 Then first = i
		If waitingTimers(i)(1) < waitingTimers(first)(1) Then first = i
	Next
	If first = 0 Then Exit Function
	one = waitingTimers(first)
	waitingTimers.Remove first
	clockTime = one(1)
	isWaiting = True
	Do While JobsNow() < clockStart + clockTime
		DoEvents
	Loop
	isWaiting = False
	stoppedTimer = 0
	CallWith one(3), one(4)
	If one(2) > 0 And stoppedTimer <> one(0) Then
		one(1) = clockTime + one(2)
		waitingTimers.Add one
	End If
	TimerStep = True
End Function`,
	),
	CallWith: P(
		[],
		`' Calls a function value with the arguments of an array (up to three).
Public Sub CallWith(ByVal f As Object, ByVal args As Variant)
	Select Case UBound(args)
		Case -1: f.Apply
		Case 0: f.Apply args(0)
		Case 1: f.Apply args(0), args(1)
		Case Else: f.Apply args(0), args(1), args(2)
	End Select
End Sub`,
	),
	TimerStart: P(
		['JobsStart'],
		`' setTimeout, and setInterval when repeats: f runs once delay milliseconds have passed. Its number.
Public Function TimerStart(ByVal f As Object, ByVal delay As Variant, ByVal repeats As Boolean, ParamArray args() As Variant) As Long
	Dim ms As Double, given As Variant
	If waitingTimers Is Nothing Then JobsStart
	If IsNumeric(delay) Then ms = Fix(CDbl(delay))
	If ms < 1 Or ms > 2147483647# Then ms = 1
	given = args
	lastTimer = lastTimer + 1
	waitingTimers.Add Array(lastTimer, clockTime + ms, IIf(repeats, ms, 0), f, given)
	TimerStart = lastTimer
End Function`,
	),
	TimerStop: P(
		['JobsStart'],
		`' clearTimeout and clearInterval.
Public Sub TimerStop(ByVal id As Variant)
	Dim i As Long
	If waitingTimers Is Nothing Then JobsStart
	If IsObject(id) Then Exit Sub
	If IsEmpty(id) Or IsNull(id) Then Exit Sub
	stoppedTimer = id
	For i = waitingTimers.Count To 1 Step -1
		If waitingTimers(i)(0) = id Then waitingTimers.Remove i
	Next
End Sub`,
	),
	QueueJob: P(
		['JobsAdd'],
		`' queueMicrotask(f).
Public Sub QueueJob(ByVal f As Object)
	JobsAdd Array("call", f)
End Sub`,
	),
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
	If IsMissing(value) Then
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
	If IsMissing(reason) Then reason = Empty
	PromiseSettle p, 2, reason
End Sub`,
	),
	PromiseOf: P(
		['PromiseMake', 'PromiseResolve', 'IsPromise'],
		`' Promise.resolve(value): the value itself when it is a promise.
Public Function PromiseOf(Optional ByVal value As Variant) As Object
	If IsMissing(value) Then value = Empty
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
		['LetAny', 'PromiseResolve', 'PromiseReject'],
		`' Settles a promise with what f gives for a value; f gives the promise itself while it goes on.
Public Sub PromiseCall(ByVal p As Object, ByVal f As Object, ByVal value As Variant)
	Dim result As Variant, reason As String
	On Error GoTo Failed
	LetAny result, f.Apply(value)
	On Error GoTo 0
	If IsObject(result) Then
		If result Is p Then Exit Sub
	End If
	PromiseResolve p, result
	Exit Sub
Failed:
	reason = Err.Description
	Resume Rejected
Rejected:
	On Error GoTo 0
	PromiseReject p, reason
End Sub`,
	),
	PromiseNew: P(
		['PromiseMake', 'PromiseReject'],
		`' new Promise(executor): run gets the promise and settles it.
Public Function PromiseNew(ByVal run As Object) As Object
	Dim p As Object, reason As String
	Set p = PromiseMake()
	Set PromiseNew = p
	On Error GoTo Failed
	run.Apply p
	Exit Function
Failed:
	reason = Err.Description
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
		['LetAny', 'PromiseMake', 'PromiseOf', 'PromiseReact', 'PromiseResolve', 'PromiseReject'],
		`' Runs the function of p.finally(f), then settles its promise as p was.
Public Sub PromiseFinally(ByVal after As Object, ByVal f As Object, ByVal state As Long, ByVal value As Variant)
	Dim result As Variant, reason As String, kept As Object
	On Error GoTo Failed
	LetAny result, f.Apply()
	On Error GoTo 0
	Set kept = PromiseMake()
	PromiseReact PromiseOf(result), Array("keep", kept, state, value)
	PromiseResolve after, kept
	Exit Sub
Failed:
	reason = Err.Description
	Resume Rejected
Rejected:
	On Error GoTo 0
	PromiseReject after, reason
End Sub`,
	),
	PromiseAwait: P(
		['PromiseOf', 'PromiseReact', 'JobsStep', 'ToText'],
		`' await value: runs what waits until the promise is settled; its value, or its reason as an error.
Public Function PromiseAwait(Optional ByVal value As Variant) As Variant
	Dim p As Object, mark As Object
	Set p = PromiseOf(value)
	Set mark = CreateObject("Scripting.Dictionary")
	PromiseReact p, Array("await", mark)
	Do Until mark.Exists("done")
		If Not JobsStep() Then Err.Raise vbObjectError + 513, , "This await never ends: nothing is left that could settle its promise"
	Loop
	If p("[[PromiseState]]") = 2 Then Err.Raise vbObjectError + 513, , ToText(p("value"))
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
		['PromiseMake', 'PromiseOf', 'PromiseReact', 'PromiseResolve', 'PromiseReject'],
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
		If how = "any" Then PromiseReject out, "All promises were rejected"
	End If
	For Each item In items
		PromiseReact PromiseOf(item), Array("join", group, count)
		count = count + 1
	Next
	Set PromiseJoin = out
End Function`,
	),
	PromiseJoined: P(
		['NewObject', 'PromiseResolve', 'PromiseReject'],
		`' One promise of a PromiseJoin is settled.
Public Sub PromiseJoined(ByVal group As Object, ByVal index As Long, ByVal state As Long, ByVal value As Variant)
	Dim all() As Variant, i As Long
	Select Case group("how")
		Case "race"
			If state = 1 Then PromiseResolve group("promise"), value Else PromiseReject group("promise"), value
			Exit Sub
		Case "any"
			If state = 1 Then PromiseResolve group("promise"), value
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
	If group("how") = "any" Then
		PromiseReject group("promise"), "All promises were rejected"
		Exit Sub
	End If
	ReDim all(0 To group("count") - 1)
	For i = 0 To UBound(all)
		If IsObject(group(i)) Then Set all(i) = group(i) Else all(i) = group(i)
	Next
	PromiseResolve group("promise"), all
End Sub`,
	),
};
