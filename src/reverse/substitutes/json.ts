// `JSON.stringify` and `JSON.parse`, by procedures of the support module. The function or the list of
// names `stringify` takes makes a changed copy first (`JsonReplaced`, `JsonPicked`), the function
// `parse` takes goes over the parsed value (`JsonRevived`). An object of a class is what its `toJSON`
// gives, else a Dictionary of its fields, which `JsonObject` reads for each class of the program.
import type * as B from '@babel/types';
import { vbaMember } from '../../bridge/names';
import { vbaIdentifier } from '../own-names';
import type { Unlisted } from '../desugar/private-names';
import type { ExpressionWriter } from '../expressions';
import { P, type SupportProcedure } from '../support-procedure';
import { atom, stringOut, type Out } from '../syntax';

const isNothing = (e: B.Node | undefined): boolean =>
	!e || e.type === 'NullLiteral' || (e.type === 'Identifier' && e.name === 'undefined');

export function jsonCall(
	x: ExpressionWriter,
	e: B.CallExpression,
	name: string,
	args: readonly B.Expression[],
): Out | null {
	const { support } = x.ctx.generated;
	const [value, second, indent] = args;
	if (!value) return null;
	if (name === 'parse') {
		x.ctx.substitute(
			e,
			'JSON.parse gives a Scripting.Dictionary for an object (Windows only), and Null for null; text that is no JSON raises error 5',
		);
		const parsed = `${support.call('JsonParse')}(${x.text(value)})`;
		if (isNothing(second)) return atom(parsed);
		const f = functionOf(x, second as B.Expression);
		if (!f) return x.unsupported(e, 'The second argument of JSON.parse must be a function');
		return atom(`${support.call('JsonRevived')}("", ${parsed}, ${f.text}, ${f.count})`);
	}
	if (name !== 'stringify') return null;
	const refused = classObjects(x);
	const cls = x.classOf(value);
	const why = cls ? refused.get(cls.name) : undefined;
	if (why) return x.unsupported(e, `JSON.stringify cannot write a ${cls?.name}: ${why}`);
	x.ctx.substitute(
		e,
		'JSON.stringify writes Dictionaries, arrays and values, and a Map as the object of its keys',
	);
	let subject = x.sub.regexps.items(value) ?? x.text(value);
	if (!isNothing(second)) {
		const f = functionOf(x, second as B.Expression);
		const picked = x.isArray(second as B.Expression);
		if (!f && !picked)
			return x.unsupported(
				e,
				'The second argument of JSON.stringify must be written as a function or as an array of names: its type does not tell which it is',
			);
		subject = f
			? `${support.call('JsonReplaced')}("", ${subject}, ${f.text}, ${f.count})`
			: `${support.call('JsonPicked')}(${subject}, ${x.text(second as B.Expression)})`;
	}
	return atom(
		`${support.call('JsonText')}(${subject}${isNothing(indent) ? '' : `, ${x.text(indent as B.Expression)}`})`,
	);
}

/** A function given to JSON, with how many of its two arguments it takes. */
function functionOf(x: ExpressionWriter, e: B.Expression): { text: string; count: number } | null {
	let count = 2;
	if (e.type === 'ArrowFunctionExpression' || e.type === 'FunctionExpression') {
		count = Math.min(e.params.length, 2);
		const key = e.params[0];
		if (key?.type === 'Identifier' && !key.typeAnnotation)
			key.typeAnnotation = {
				type: 'TSTypeAnnotation',
				typeAnnotation: { type: 'TSStringKeyword' },
			} as B.TSTypeAnnotation;
	} else {
		if (!x.kindOf(e)?.callable) return null;
		if (e.type === 'Identifier')
			count = Math.min(x.sub.lambdas.moduleCallee(e)?.params ?? count, 2);
	}
	return { text: x.text(e), count };
}

/** Whether a method or a field is one of the class's own, not of the class itself. */
const own = (m: B.ClassBody['body'][number]): boolean => !(m as { static?: boolean }).static;

/** Writes `JsonObject` for the classes of the program; gives those it cannot read, with why. */
function classObjects(x: ExpressionWriter): ReadonlyMap<string, string> {
	const { program, generated } = x.ctx;
	const refused = new Map<string, string>();
	const cases: string[] = [];
	const uses = new Set<string>();
	for (const { name, kind, handwritten } of program.files) {
		const d = kind === 'class' && handwritten ? program.classDeclaration(name) : null;
		if (!d) continue;
		const cls = `\t\tCase ${stringOut(vbaIdentifier(name)).text}`;
		const method = d.body.body.find(
			(m): m is B.ClassMethod =>
				m.type === 'ClassMethod' &&
				own(m) &&
				m.key.type === 'Identifier' &&
				m.key.name === 'toJSON',
		);
		const fields = fieldsOf(d);
		const hidden = fields.find((f) => f.hidden);
		let why = '';
		if (method?.params.length) why = 'its toJSON takes an argument, which VBA does not give it';
		else if (!method && hidden)
			why = `its field ${hidden.name} is private, which only the class itself can read in VBA: give the class a toJSON method`;
		if (why) {
			refused.set(name, why);
			cases.push(cls, `\t\t\tErr.Raise 5, , ${stringOut(`${name}: ${why}`).text}`);
		} else if (method) cases.push(cls, '\t\t\tout = Array(value.toJSON())');
		else {
			uses.add('NewObject');
			const items = fields.map((f) => `${stringOut(f.name).text}, value.${vbaMember(f.name)}`);
			const lines: string[] = [];
			for (let i = 0; i < items.length; i += 4) lines.push(items.slice(i, i + 4).join(', '));
			cases.push(cls, `\t\t\tout = Array(NewObject(${lines.join(', _\n\t\t\t\t')}))`);
		}
	}
	if (cases.length) generated.support.provide('JsonObject', () => jsonObject(cases, [...uses]));
	return refused;
}

const jsonObject = (cases: readonly string[], uses: readonly string[]): SupportProcedure =>
	P(
		uses,
		`' What an object of a class has for JSON: what its toJSON gives, or its fields.
Public Function JsonObject(ByVal value As Object) As Variant
	Dim out As Variant
	Select Case TypeName(value)
${cases.join('\n')}
		Case Else
			Err.Raise 5, , "Only arrays, Dictionaries and values can be written as JSON"
	End Select
	If IsObject(out(0)) Then Set JsonObject = out(0) Else JsonObject = out(0)
End Function`,
	);

/** The fields of an object of a class in TypeScript's order: parameter properties, then the declared. */
export function fieldsOf(d: B.ClassDeclaration): { name: string; hidden: boolean }[] {
	const out: { name: string; hidden: boolean }[] = [];
	const isHidden = (a: string | null | undefined): boolean => a === 'private' || a === 'protected';
	for (const m of d.body.body) {
		if (m.type !== 'ClassMethod' || m.kind !== 'constructor') continue;
		for (const p of m.params) {
			if (p.type !== 'TSParameterProperty') continue;
			const id = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
			if (id.type === 'Identifier')
				out.push({
					name: id.name,
					hidden: p.accessibility !== 'public' && p.accessibility != null,
				});
		}
	}
	for (const m of d.body.body)
		if (
			m.type === 'ClassProperty' &&
			own(m) &&
			m.key.type === 'Identifier' &&
			!(m as Unlisted).unlisted
		)
			out.push({ name: m.key.name, hidden: isHidden(m.accessibility) });
	return out;
}
