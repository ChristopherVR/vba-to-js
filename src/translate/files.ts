// File statements share the same references, expression translators and
// output list as other VBA statements. Carry declared field types separately.
import type { Expression, Statement } from 'vba-interpreter/lang';
import type { StaticType } from 'vba-interpreter/semantic';
import { call, id, lit, member, str, exprStmt, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { at } from './context';
import { widthExpression } from './types';
import type { ExpressionTranslator } from './expressions';
import { variantExpr } from './numeric-variant';

/** Field order and fixed widths come from the VBA declaration, not JS types. */
export function recordLayout(x: ExpressionTranslator, type: StaticType): Expr | undefined {
	if (type.kind !== 'udt') return;
	const fields: Expr[] = [];
	for (const field of type.udt.fields) {
		const t = field.type;
		if (t.kind !== 'scalar' && t.kind !== 'variant') return;
		const width = widthExpression(x, t);
		if (t.kind === 'scalar' && t.fixedLength && width === undefined) return;
		fields.push({
			kind: 'array',
			items: [
				str(field.name),
				str(t.kind === 'scalar' ? t.name : 'Variant'),
				...(width === undefined ? [] : [width]),
			],
		});
	}
	return { kind: 'array', items: fields };
}

type Files = Extract<
	Statement,
	{
		kind:
			| 'Open'
			| 'Close'
			| 'Name'
			| 'Seek'
			| 'Width'
			| 'Lock'
			| 'Unlock'
			| 'LineInput'
			| 'Input'
			| 'Write'
			| 'Get'
			| 'Put';
	}
>;

export function fileStatement(body: BodyTranslator, s: Files): Stmt[] {
	const x = body.x;
	const operand = (e: Expression) => x.expr(e);
	const text = (name: string | null) => (name === null ? lit('null') : str(name));
	const emit = (...args: Expr[]) => [
		exprStmt(call(member(x.helper('VbaFiles'), s.kind), args), at(s.span)),
	];
	const ref = (e: Expression) => x.calls.args.reference(e);
	const field = (e: Expression) => {
		const type = x.typeOf(e);
		return str(type.kind === 'scalar' ? type.name : 'Variant');
	};
	switch (s.kind) {
		case 'Open':
			return emit(
				operand(s.path),
				text(s.mode),
				text(s.access),
				text(s.lock),
				operand(s.fileNumber),
				...(s.recordLength ? [operand(s.recordLength)] : []),
			);
		case 'Close':
			return emit(...s.fileNumbers.map(operand));
		case 'Name':
			return emit(operand(s.oldPath), operand(s.newPath));
		case 'Width':
			return emit(operand(s.fileNumber), operand(s.width));
		case 'Seek':
			return emit(operand(s.fileNumber), operand(s.position));
		case 'Lock':
		case 'Unlock':
			if (s.from || s.to)
				return body.untranslated(s, 'Record range locking requires a compiled program');
			return emit(operand(s.fileNumber));
		case 'LineInput':
			return emit(operand(s.fileNumber), ref(s.target));
		case 'Input':
			return emit(
				operand(s.fileNumber),
				...s.targets.map((t): Expr => ({ kind: 'array', items: [ref(t), field(t)] })),
			);
		case 'Write':
			return emit(
				operand(s.fileNumber),
				text(s.items.at(-1)?.separator ?? null),
				...s.items.flatMap((i) => (i.value ? [variantExpr(x, i.value)] : [])),
			);
		case 'Get':
		case 'Put': {
			const type = x.typeOf(s.target);
			const layout = recordLayout(x, type);
			if (!layout && type.kind !== 'scalar' && type.kind !== 'variant')
				return body.untranslated(s, 'Record and array file transfers require a compiled program');
			const width = widthExpression(x, type);
			if (type.kind === 'scalar' && type.fixedLength && width === undefined)
				return body.untranslated(s, 'Dynamic field widths require a compiled program');
			return emit(
				operand(s.fileNumber),
				s.recordNumber ? operand(s.recordNumber) : id('undefined'),
				s.kind === 'Get' ? ref(s.target) : operand(s.target),
				layout ?? field(s.target),
				...(width === undefined ? [] : [width]),
			);
		}
	}
}
