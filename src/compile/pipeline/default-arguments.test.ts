// Arguments given to a default member: after `obj!key`, and by name through a Variant.
import { expect, it } from 'vitest';
import { compileProgram } from './compile';

const grid = `Private items As New Collection
Public Property Get Cell(ByVal row As Long, ByVal col As Long) As Variant
Attribute Cell.VB_UserMemId = 0
    Cell = items(row & "," & col)
End Property
Public Property Let Cell(ByVal row As Long, ByVal col As Long, ByVal v As Variant)
    items.Add v, row & "," & col
End Property
`;

async function run(body: string) {
	const out: string[] = [];
	const r = await compileProgram({
		modules: [
			{ name: 'M', kind: 'standard', source: `Sub Main()\n${body}\nEnd Sub\n` },
			{ name: 'Grid', kind: 'class', source: grid },
		],
		session: { debug: { print: (line: string) => void out.push(line) } },
	}).run('Main');
	return { out, error: r.error?.number };
}

it('indexes what a dictionary access returned', async () => {
	const { out, error } = await run(`Dim outer As New Collection, inner As New Collection
outer.Add inner, "g"
inner.Add 5, "e"
Debug.Print outer!g("e"); outer!g!e; outer("g")("e")
Dim list As New Collection
list.Add Array(7, 8), "a"
Debug.Print list!a(1)`);
	expect(error).toBeUndefined();
	expect(out).toEqual([' 5  5  5 ', ' 8 ']);
});

it('stores through a dictionary access with arguments', async () => {
	const { out, error } = await run(`Dim outer As New Collection, g As New Grid
outer.Add g, "g"
outer!g(1, 2) = 9
Debug.Print g(1, 2); outer!g(1, 2)`);
	expect(error).toBeUndefined();
	expect(out).toEqual([' 9  9 ']);
});

it('places named arguments of a default member reached through a Variant', async () => {
	const { out, error } = await run(`Dim v As Variant
Set v = New Grid
v(col:=2, row:=1) = 6
Debug.Print v(1, 2); v(col:=2, row:=1)`);
	expect(error).toBeUndefined();
	expect(out).toEqual([' 6  6 ']);
});

it('refuses a name the default member does not have', async () => {
	const { error } = await run(`Dim v As Variant
Set v = New Grid
Debug.Print v(1, depth:=2)`);
	expect(error).toBe(448);
});

it('passes named arguments to a host object that is assigned to', async () => {
	const { out, error } = await run(`Dim d As Object, v As Variant
Set d = CreateObject("Scripting.Dictionary")
d.Item(Key:="a") = 1
d(Key:="b") = 2
Set v = d
v(Key:="c") = 3
Set d.Item(Key:="d") = New Grid
Debug.Print Join(d.Keys, ","); d("a"); d("b"); d("c"); TypeName(d("d"))`);
	expect(error).toBeUndefined();
	expect(out).toEqual(['a,b,c,d 1  2  3 Grid']);
});
