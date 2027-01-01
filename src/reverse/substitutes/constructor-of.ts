// The class of an object: `x.constructor === Shape` and `x.constructor.name` are its TypeName.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import type { ClassOrigin } from '../desugar/class-origin';
import { vbaIdentifier } from '../own-names';
import { classNameOf } from '../support-errors';
import { bare } from './bare';
import { atom, PREC, stringOut, type Out } from '../syntax';

/** `x` of `x.constructor`. */
function ownerOf(n: B.Node): B.Expression | null {
	const e = bare(n);
	const isIt =
		e.type === 'MemberExpression' &&
		!e.computed &&
		e.property.type === 'Identifier' &&
		e.property.name === 'constructor';
	return isIt && e.object.type !== 'Super' ? e.object : null;
}

/** Makes `ClassNameOf` give the TypeScript names of the classes that have another in VBA. */
function nameRenamed(x: ExpressionWriter): void {
	const { program, generated } = x.ctx;
	const cases = program.files.flatMap(({ name }) => {
		const named = (program.classDeclaration(name)?.body as ClassOrigin | undefined)?.named;
		if (named === undefined) return [];
		return [
			`\t\tCase ${stringOut(vbaIdentifier(name)).text}`,
			`\t\t\tClassNameOf = ${stringOut(named).text}`,
		];
	});
	if (!cases.length) return;
	generated.support.provide('ClassNameOf', () => classNameOf(cases));
}

/** `x.constructor.name`. */
export function className(
	x: ExpressionWriter,
	e: B.MemberExpression | B.OptionalMemberExpression,
): Out | null {
	if (!x.ctx.handwritten || e.computed) return null;
	if (e.property.type !== 'Identifier' || e.property.name !== 'name') return null;
	const owner = ownerOf(e.object);
	if (!owner) return null;
	x.ctx.substitute(e, 'The name of the class of an object is its TypeName, as TypeScript names it');
	const { support } = x.ctx.generated;
	nameRenamed(x);
	return atom(`${support.call('ClassNameOf')}(${x.text(owner)})`);
}

/** `x.constructor === Shape`. */
export function isExactly(x: ExpressionWriter, a: B.Node, b: B.Node, not: boolean): Out | null {
	if (!x.ctx.handwritten) return null;
	const [left, right] = [ownerOf(a), ownerOf(b)];
	const name = (e: B.Node): string | null => {
		const cls = bare(e);
		return cls.type === 'Identifier' && x.ctx.program.classDeclaration(cls.name) ? cls.name : null;
	};
	const other = left ? (right ? null : name(b)) : right ? name(a) : null;
	const operator = not ? '<>' : '=';
	const owner = left ?? right;
	if (!owner) return null;
	const of = `TypeName(${x.text(owner)}) ${operator} `;
	if (left && right) return { text: `${of}TypeName(${x.text(right)})`, prec: PREC.compare };
	return other === null ? null : { text: `${of}${stringOut(other).text}`, prec: PREC.compare };
}
