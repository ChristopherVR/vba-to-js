// What a program asks of an object of a class as if it were a Dictionary: `Object.keys(o)` and the
// like take its fields, which `ShowFields` already lists for console.log, and `'bark' in pet` asks
// whether its class has a member of that name.
import type * as B from '@babel/types';
import type { ClassOrigin } from '../desugar/class-origin';
import type { Unlisted } from '../desugar/private-names';
import type { ExpressionWriter } from '../expressions';
import type { ClassInfo } from '../class-info';
import { vbaIdentifier } from '../own-names';
import { P } from '../support-procedure';
import { atom, stringOut, type Out } from '../syntax';
import { fieldsOf } from './class-fields';
import { classFields, listable } from './shown-fields';

/** The class of an object, `this` too. */
export const ownerOf = (x: ExpressionWriter, e: B.Node): ClassInfo | null =>
	e.type === 'ThisExpression' ? x.ctx.info.cls : x.classOf(e);

/** The fields of an object of a class as a Dictionary; null when some of them have no value here. */
export function fieldsAsRecord(x: ExpressionWriter, e: B.Expression, names = false): string | null {
	const cls = ownerOf(x, e);
	// An object type whose objects have accessors is known as Object.
	const t = cls ? null : x.kindOf(e);
	if (!cls && !(x.ctx.handwritten && t?.object && t.name === 'Object' && !t.dict && !t.array))
		return null;
	const origin: ClassOrigin | null | undefined =
		cls && x.ctx.program.classDeclaration(cls.name)?.body;
	// (The functions of an object literal are no values of the class that stands for it.)
	const isFunction = origin
		? origin.ofLiteral?.some((p) => p.says?.startsWith('[Function'))
		: cls && [...cls.members.values()].some((m) => m.kind === 'method');
	if (!names && isFunction) return null;
	classFields(x.ctx);
	return `${x.ctx.generated.support.call('FieldsOf')}(${x.text(e)})`;
}

/** The properties of an object that is copied into another, as VBA text. */
export function copied(x: ExpressionWriter, e: B.Expression): string {
	const fields = fieldsAsRecord(x, e);
	if (fields !== null) return fields;
	if (x.ctx.handwritten && ownerOf(x, e))
		x.ctx.unsupported(
			e,
			'This copy of an object with methods has no VBA form (VBA has to know every property): name the properties in place of the spread, or write a class with a method that makes the copy',
		);
	// A value of no known type may be an object of a class too.
	const t = x.ctx.handwritten ? x.kindOf(e) : null;
	const isUnknown = x.ctx.handwritten && (!t || (t.name === 'Variant' && !t.dict && !t.json));
	return isUnknown ? listable(x.ctx, x.text(e), true) : x.text(e);
}

/** `Object.assign(o, ...sources)` into an object of a class, whose members are stored by name. */
export function assignFields(
	x: ExpressionWriter,
	e: B.CallExpression,
	[target, ...sources]: readonly B.Expression[],
): Out | null {
	const cls = target && ownerOf(x, target);
	const d = cls && x.ctx.program.classDeclaration(cls.name);
	if (!target || !d) return null;
	// Only the class itself can store into a private field, and not by its name.
	const hidden = new Set(fieldsOf(d).flatMap((f) => (f.hidden ? [f.name] : [])));
	const isHidden = (source: B.Expression): boolean => {
		const shape = x.kindOf(source)?.shape;
		return !shape || !!shape.item || shape.names.some((name) => hidden.has(name));
	};
	if (hidden.size && sources.some(isHidden)) return null;
	x.ctx.substitute(e, 'Object.assign stores each item into the member of that name (CallByName)');
	classFields(x.ctx);
	const texts = [target, ...sources].map((a) => x.text(a));
	return atom(`${x.ctx.generated.support.call('AssignFields')}(${texts.join(', ')})`);
}

/** `key in o` where `o` may be an object of a class. */
export function hasMember(x: ExpressionWriter, key: string, of: B.Expression): Out {
	const { support } = x.ctx.generated;
	const { program } = x.ctx;
	const isOpen = (d: B.ClassDeclaration): boolean =>
		!!(d.body as ClassOrigin).others || d.body.body.some((m) => (m as Unlisted).added);
	const some = program.files.some(({ name, kind, handwritten }) => {
		const d = kind === 'class' && handwritten ? program.classDeclaration(name) : null;
		return !!d && isOpen(d);
	});
	if (some) {
		classFields(x.ctx);
		support.call('FieldsOf');
	}
	support.provide('HasMember', () => {
		const cases = program.files.flatMap(({ name, kind, handwritten }) => {
			const d = kind === 'class' && handwritten ? program.classDeclaration(name) : null;
			if (!d) return [];
			const names = new Set<string>();
			for (const m of d.body.body) {
				// (Only some objects have these.)
				if ((m as Unlisted).added || (m as Unlisted).unlisted) continue;
				const at = m as { key?: B.Node; static?: boolean; kind?: string; params?: B.Node[] };
				if (at.static) continue;
				if (at.kind === 'constructor')
					for (const p of at.params ?? []) {
						if (p.type !== 'TSParameterProperty') continue;
						const q = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
						if (q.type === 'Identifier') names.add(q.name);
					}
				else if (at.key?.type === 'Identifier') names.add(at.key.name);
			}
			const list = stringOut(`,${[...names].join(',')},`).text;
			const named = stringOut(vbaIdentifier(name)).text;
			return [
				`\t\tCase ${named}: HasMember = InStr(${list}, "," & key & ",") > 0${isOpen(d) ? ' Or FieldsOf(value).Exists(key)' : ''}`,
			];
		});
		const inObject = cases.length
			? `	Select Case TypeName(value)
${cases.join('\n')}
		Case Else: If IsRecord(value) Then HasMember = value.Exists(key)
	End Select`
			: '	If IsRecord(value) Then HasMember = value.Exists(key)';
		return P(
			['IsRecord', 'ArrayLength', ...(some ? ['FieldsOf'] : [])],
			`' Whether an object has a member of this name, or an array an item at this position (key in value).
Public Function HasMember(ByVal value As Variant, ByVal key As String) As Boolean
	If IsArray(value) Then
		If key = "length" Then HasMember = True
		If Len(key) > 0 And Not key Like "*[!0-9]*" Then HasMember = CDbl(key) < ArrayLength(value)
		Exit Function
	End If
	If Not IsObject(value) Then Err.Raise 13
${inObject}
End Function`,
		);
	});
	return atom(`${support.call('HasMember')}(${x.text(of)}, ${key})`);
}
