// The support module's queue of jobs and list of timers, taken one at a time in the order
// JavaScript's event loop takes them: by an `await`, and by the procedure a run starts with, which
// takes what is left before it ends.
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

export const JOB_PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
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
};
