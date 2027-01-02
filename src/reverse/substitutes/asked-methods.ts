// `if (x.post)` and `typeof x.post`, where nothing tells what `x` is and some class has a method
// `post`: VBA would call the method, so the class of the object is asked first.
import type * as B from '@babel/types';
import { keyName } from '../desugar/rewrite';
import type { ModuleContext } from '../context';
import type { GeneratedModules } from '../generated';
import { vbaIdentifier } from '../own-names';
import { P } from '../support-procedure';
import { stringOut } from '../syntax';

/** The procedures of TsSupport that ask for a method, by what they give. */
export const ASKS: Readonly<Record<string, string>> = {
	IsThere: 'Boolean',
	TypeOfMember: 'String',
	MethodOf: 'Variant',
	CallNamed: 'Variant',
};

const isOptional = (p: B.Node): boolean =>
	p.type === 'AssignmentPattern' || (p.type === 'Identifier' && !!p.optional);

const made = new WeakMap<GeneratedModules, string>();

interface Site {
	readonly ctx: ModuleContext;
}

/** The class of a method that is used as a value, made when first used. */
function methodClass(x: Site): string {
	const { generated, options } = x.ctx;
	const known = made.get(generated);
	if (known !== undefined) return known;
	const { support } = generated;
	for (const used of ['CallMemberAll', 'GivenTo', 'LetAny']) support.call(used);
	const body = (head: string, given: string): string[] => [
		`Public Function ${head} As Variant`,
		'\tDim result As Variant',
		...(given === 'args' ? [] : [`\tDim ${given} As Variant`, `\t${given} = args`]),
		`\t${support.name}.LetAny result, ${support.name}.CallMemberAll(Owner, Key, ${support.name}.GivenTo(Owner, Key, ${given}))`,
		`\tIf IsObject(result) Then Set ${head.replace(/\(.*/s, '')} = result Else ${head.replace(/\(.*/s, '')} = result`,
		'End Function',
	];
	const { name } = generated.addClass(
		'TsMethod',
		() =>
			[
				'Option Explicit',
				"' A method as a function value: Apply calls it on its own object.",
				'Public Owner As Object',
				'Public Key As String',
				...(support.hasFunctionFields ? ['Public Fields As Object'] : []),
				...body('Apply(ParamArray args() As Variant)', 'given'),
				...body('ApplyAll(ByVal args As Variant)', 'args'),
			].map((l) => l.replace(/^\t+/, (t) => options.indent.repeat(t.length))),
		['Apply', 'ApplyAll'].map((n) => ({ name: n, kind: 'Function', scope: 'Public' }) as const),
	);
	support.functionClass(name);
	made.set(generated, name);
	return name;
}

/** Gives TsSupport what makes a function value of a method. */
export function provideMethods(x: Site): void {
	const name = methodClass(x);
	provideTakes(x);
	x.ctx.generated.support.provide('MethodOf', () =>
		P(
			['HasMethod', 'GetMember', 'LetAny'],
			`' value.key as a value: a method is an object that calls it.
Public Function MethodOf(ByVal value As Variant, ByVal key As String) As Variant
	Dim out As Variant, made As ${name}
	If HasMethod(value, key) Then
		Set made = New ${name}
		Set made.Owner = value
		made.Key = key
		Set out = made
	Else
		LetAny out, GetMember(value, key)
	End If
	If IsObject(out) Then Set MethodOf = out Else MethodOf = out
End Function`,
		),
	);
}

/** Gives TsSupport how many arguments the methods of the program take. */
export function provideTakes(x: Site): void {
	const { program, generated } = x.ctx;
	generated.support.provide('MethodTakes', () => {
		const cases = [...program.classes.values()].flatMap((c) => {
			const names = (program.classDeclaration(c.name)?.body.body ?? []).flatMap((m) => {
				if (m.type !== 'ClassMethod' || m.kind !== 'method') return [];
				const name = keyName(m);
				const isOpen = m.params.some((p) => p.type === 'RestElement');
				if (name === null || isOpen) return [];
				let needs = m.params.length;
				while (needs > 0 && isOptional(m.params[needs - 1] as B.Node)) needs--;
				return [`${name.toLowerCase()}:${m.params.length}/${needs}`];
			});
			if (!names.length) return [];
			const cls = stringOut(vbaIdentifier(c.name)).text;
			return [`\t\tCase ${cls}: list = ${stringOut(`,${names.join(',')},`).text}`];
		});
		return P(
			[],
			`' How many arguments a method takes, or -1 where that is any number, and how many it needs.
Private Function MethodTakes(ByVal value As Variant, ByVal key As String, ByRef needs As Long) As Long
	Dim list As String, at As Long
	Select Case TypeName(value)
${cases.join('\n')}
	End Select
	at = InStr(list, "," & LCase$(key) & ":")
	MethodTakes = -1
	If at = 0 Then Exit Function
	MethodTakes = Val(Mid$(list, at + Len(key) + 2))
	needs = Val(Mid$(list, InStr(at, list, "/") + 1))
End Function`,
		);
	});
}

/** Gives TsSupport what makes an object of the class that another has. */
export function provideLike({ ctx: { program, generated } }: Site): void {
	generated.support.provide('NewLike', () => {
		const cases = [...program.classes.values()].flatMap((c) => {
			const declaration = program.classDeclaration(c.name);
			if (!declaration || declaration.abstract) return [];
			const name = vbaIdentifier(c.name);
			return [`\t\tCase ${stringOut(name).text}: Set NewLike = New ${name}`];
		});
		return P(
			['NewObject'],
			`' A new object of the class of another one (Object.create(Object.getPrototypeOf(value))).
Public Function NewLike(ByVal value As Object) As Object
	Select Case TypeName(value)
${[...cases, '\t\tCase Else: Set NewLike = NewObject()'].join('\n')}
	End Select
End Function`,
		);
	});
}

/** Gives TsSupport the methods that the classes of the program have. */
export function provideAsked(x: Site): void {
	const { support } = x.ctx.generated;
	support.provide('HasMethod', () => {
		const { program } = x.ctx;
		const cases = [...program.classes.values()].flatMap((c) => {
			const names = [...c.members].flatMap(([name, m]) => (m.kind === 'method' ? [name] : []));
			if (!names.length || !program.classDeclaration(c.name)) return [];
			const list = stringOut(`,${names.join(',')},`).text;
			const cls = stringOut(vbaIdentifier(c.name)).text;
			return [`\t\tCase ${cls}: HasMethod = InStr(${list}, "," & LCase$(key) & ",") > 0`];
		});
		return P(
			[],
			`' Whether the class of an object has a method of this name.
Private Function HasMethod(ByVal value As Variant, ByVal key As String) As Boolean
	Select Case TypeName(value)
${cases.join('\n')}
	End Select
End Function`,
		);
	});
}
