// The CPU-heavy macros the interpreter benchmarks (vba-interpreter bench/interp.bench.ts), kept
// identical so the two executors are compared on the same sources.
import { hostClass, type Value, type VbaObject } from 'vba-interpreter/runtime';

export interface BenchCase {
	readonly name: string;
	readonly source: string;
	readonly globals?: Record<string, VbaObject>;
	/** Class modules compiled with `Module1`. */
	readonly classes?: readonly { readonly name: string; readonly source: string }[];
}

const sync = hostClass<null>({ name: 'Host', members: { Id: { get: (_s, a) => a[0] as Value } } })(
	null,
);
const async = hostClass<null>({
	name: 'Host',
	members: { Id: { get: async (_s, a) => a[0] as Value } },
})(null);

const HOST_LOOP =
	'Function Main() As Long\n  Dim i As Long, t As Long\n  For i = 1 To 100000\n    t = t + Host.Id(1)\n  Next\n  Main = t\nEnd Function\n';

export const CASES: readonly BenchCase[] = [
	{
		name: 'string concat loop (100k)',
		source:
			'Function Main() As Long\n  Dim s As String, i As Long\n  For i = 1 To 100000\n    s = s & Chr$(65 + i Mod 26)\n    If Len(s) > 1000 Then s = ""\n  Next\n  Main = Len(s)\nEnd Function\n',
	},
	{
		name: 'nested loops over a 300x300 array',
		source:
			'Function Main() As Double\n  Dim a(1 To 300, 1 To 300) As Double, i As Long, j As Long, t As Double\n  For i = 1 To 300\n    For j = 1 To 300\n      a(i, j) = i * j\n    Next\n  Next\n  For i = 1 To 300\n    For j = 1 To 300\n      t = t + a(i, j) / 2\n    Next\n  Next\n  Main = t\nEnd Function\n',
	},
	{
		name: 'recursive fib(24)',
		source:
			'Function Fib(ByVal n As Long) As Long\n  If n < 2 Then\n    Fib = n\n  Else\n    Fib = Fib(n - 1) + Fib(n - 2)\n  End If\nEnd Function\nFunction Main() As Long\n  Main = Fib(24)\nEnd Function\n',
	},
	{
		name: 'bubble sort of 1500 Variants',
		source:
			'Function Main() As Long\n  Dim a() As Variant, i As Long, j As Long, t As Variant, n As Long\n  n = 1500\n  ReDim a(1 To n)\n  For i = 1 To n\n    a(i) = (i * 7919) Mod 1000\n  Next\n  For i = 1 To n - 1\n    For j = 1 To n - i\n      If a(j) > a(j + 1) Then t = a(j): a(j) = a(j + 1): a(j + 1) = t\n    Next\n  Next\n  Main = a(1)\nEnd Function\n',
	},
	{ name: 'host member calls (sync host, 100k)', source: HOST_LOOP, globals: { Host: sync } },
	{ name: 'host member calls (async host, 100k)', source: HOST_LOOP, globals: { Host: async } },
];

/** A class whose Terminate turns lifetimes on for the whole program (it never runs below). */
const TERMINATOR = {
	name: 'Tracked',
	source: 'Public N As Long\nPrivate Sub Class_Terminate()\n  N = 0\nEnd Sub\n',
};
const PLAIN = { name: 'Tracked', source: 'Public N As Long\n' };

const OBJECT_CHURN =
	'Function Main() As Long\n  Dim i As Long, t As Long, o As Tracked\n  For i = 1 To 100000\n    Set o = New Tracked\n    o.N = i\n    t = t + o.N Mod 7\n  Next\n  Main = t\nEnd Function\n';

const byName = (n: string): BenchCase => CASES.find((c) => c.name === n) as BenchCase;

/**
 * The cost of lifetimes: the same sources in a program with a Class_Terminate (reference counting
 * on), and object churn with and without one.
 */
export const LIFETIME_CASES: readonly BenchCase[] = [
	{ ...byName('recursive fib(24)'), name: 'fib(24), lifetimes on', classes: [TERMINATOR] },
	{
		...byName('bubble sort of 1500 Variants'),
		name: 'bubble sort, lifetimes on',
		classes: [TERMINATOR],
	},
	{ name: '100k objects, no Terminate', source: OBJECT_CHURN, classes: [PLAIN] },
	{ name: '100k objects, with Terminate', source: OBJECT_CHURN, classes: [TERMINATOR] },
];
