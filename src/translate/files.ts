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
	return type.kind === 'udt' ? transferLayout(x, type) : undefined;
}

/** Keep arrays backed by their typed runtime storage. Record elements need
 * their own layout, including when a Get changes a dynamic array's bounds. */
function transferLayout(x: ExpressionTranslator, type: StaticType): Expr | undefined {
	// Bound expansion of recursive declarations and repeated nested records.
	let budget = 65536;
	const visit = (t: StaticType, depth: number): Expr | undefined => {
		if (depth > 128 || --budget < 0) return;
		switch (t.kind) {
			case 'scalar':
				return str(t.name);
			case 'variant':
				return str('Variant');
			case 'array': {
				if (t.element.kind === 'scalar' || t.element.kind === 'variant') return str('Array');
				if (t.element.kind !== 'udt') return;
				const layout = visit(t.element, depth + 1);
				if (layout) return { kind: 'object', entries: [{ name: 'array', value: layout }] };
				return;
			}
			case 'udt': {
				const fields: Expr[] = [];
				for (const field of t.udt.fields) {
					const layout = visit(field.type, depth + 1);
					if (!layout) return;
					const width = widthExpression(x, field.type);
					if (field.type.kind === 'scalar' && field.type.fixedLength && width === undefined) return;
					fields.push({
						kind: 'array',
						items: [str(field.name), layout, ...(width === undefined ? [] : [width])],
					});
				}
				return { kind: 'array', items: fields };
			}
		}
	};
	return visit(type, 0);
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
		case 'Unlock': {
			// The in-memory runtime checks the file number only, leaving record
			// expressions unevaluated. Retain them for edits and reverse translation.
			const record = (e: Expression): Expr => ({ kind: 'arrow', params: [], body: operand(e) });
			const args = [operand(s.fileNumber)];
			if (s.from || s.to) args.push(s.from ? record(s.from) : id('undefined'));
			if (s.to) args.push(record(s.to));
			return emit(...args);
		}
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
			const layout = transferLayout(x, type);
			if (!layout) return body.untranslated(s, 'Unsupported file transfer type or record layout');
			const width = widthExpression(x, type);
			if (type.kind === 'scalar' && type.fixedLength && width === undefined)
				return body.untranslated(s, 'Dynamic field widths require a compiled program');
			return emit(
				operand(s.fileNumber),
				s.recordNumber ? operand(s.recordNumber) : id('undefined'),
				s.kind === 'Get' ? ref(s.target) : operand(s.target),
				layout,
				...(width === undefined ? [] : [width]),
			);
		}
	}
}
