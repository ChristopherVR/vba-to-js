// Variable declarations, shared by locals, Static locals and module variables: `let x: T = init`,
// or a `Ref` cell `const x = ref<T>(init)` for a local passed to a ByRef parameter that is
// written. Fixed-width types are preserved by the module's type-only aliases.
import type { VariableSymbol } from 'vba-interpreter/semantic';
import { call, id, str, type Expr, type Stmt } from '../ts/ast';
import { at } from './context';
import type { ExpressionTranslator } from './expressions';
import { holdsObject } from './lifetime';
import { NULL_TEXT } from './null-text';
import type { TextSlot } from './null-facts';
import { fixedWidth } from './types';

/** Locals, statics and standard module variables are reference cells when declared As New. */
export function autoInstance(sym: VariableSymbol): boolean {
	return sym.scope !== 'instance' && newInstance(sym);
}

/** Whether a variable is one object declared As New, which its first use creates. */
export function newInstance(sym: VariableSymbol): boolean {
	return sym.isNew && sym.type.kind === 'object' && sym.type.className !== null;
}

/** The value a variable starts with (undefined for a Variant, which starts Empty). */
export function initialValue(x: ExpressionTranslator, sym: VariableSymbol): Expr | undefined {
	if (x.ctx.facts.nullText.has(sym)) return NULL_TEXT;
	const bounds = sym.bounds && sym.bounds.length > 0 ? x.bounds(sym.bounds).map((b) => [b]) : null;
	return x.ctx.types.initial(x, sym.type, bounds, sym.isNew);
}

/** `autoNew(() => new Score())`: a cell whose object the first read creates. */
export const autoNew = (x: ExpressionTranslator, init: Expr): Expr =>
	call(x.helper('autoNew'), [{ kind: 'arrow', params: [], body: init }]);

/** Warn once when the width cannot be represented by a fixed-width alias. */
function checkFixedLength(x: ExpressionTranslator, sym: VariableSymbol): void {
	const length = sym.declaration?.asClause?.fixedLength;
	const element = sym.type.kind === 'array' ? sym.type.element : sym.type;
	if (length && fixedWidth(x.ctx.bound, element) === undefined) {
		x.ctx.bag.warning(
			'semantics',
			`${sym.name} is a fixed-length string in VBA; TypeScript runtime initialization, padding and truncation are not preserved`,
			length.span,
		);
	}
}

/** The type of a variable, parameter or result: `NullableString` when it can hold the null string. */
export const slotType = (
	x: ExpressionTranslator,
	slot: TextSlot | null | undefined,
	type: string,
): string =>
	x.ctx.facts.nullText.has(slot)
		? type.replace(/\bstring\b/, x.ctx.imports.type('NullableString'))
		: type;

/** `let name: T = init;` for a variable, or a `Ref` cell when the variable is passed by reference. */
export function declareVariable(
	x: ExpressionTranslator,
	sym: VariableSymbol,
	name: string,
	options: { exported?: boolean; keyword?: 'let' | 'const' } = {},
): Stmt {
	checkFixedLength(x, sym);
	if (x.ctx.facts.basicLocals.has(sym)) {
		return {
			kind: 'var',
			keyword: 'const',
			name,
			init: call(x.helper('basicLocal'), [
				x.ctx.isForm ? id('this') : x.ctx.imports.hostObject(),
				str(sym.name),
			]),
		};
	}
	const declared = slotType(
		x,
		sym,
		x.ctx.types.declaration(x.ctx.facts.ranks.typed(sym), sym.declaration),
	);
	// A class connects the events of its fields; a document's module has this type to say so.
	const type =
		sym.withEvents && !x.ctx.isClass
			? `${x.ctx.imports.type('WithEvents')}<${declared}>`
			: declared;
	const init = initialValue(x, sym);
	const where = sym.declaration ? at(sym.declaration.span) : undefined;
	if (autoInstance(sym) && init) {
		return {
			kind: 'var',
			keyword: 'const',
			name,
			type: `${x.ctx.imports.type('Ref')}<${type}>`,
			init: autoNew(x, init),
			exported: options.exported,
			at: where,
		};
	}
	if (x.ctx.facts.cells.has(sym)) {
		const cell: Expr = {
			kind: 'call',
			callee: x.helper(x.proc?.objectSlots && holdsObject(sym.type) ? 'objectRef' : 'ref'),
			args: [init ?? x.helper('Empty')],
			typeArgs: [type],
		};
		return { kind: 'var', keyword: 'const', name, init: cell, at: where };
	}
	return {
		kind: 'var',
		keyword: options.keyword ?? 'let',
		name,
		type,
		init,
		exported: options.exported,
		at: where,
	};
}

/**
 * `value` stored in a `WithEvents` variable: `hookEvents` connects its events to the class's
 * methods, or to the functions of a sheet's or workbook's module through the module's object.
 */
export function hooked(x: ExpressionTranslator, sym: VariableSymbol, value: Expr): Expr {
	if (!sym.withEvents) return value;
	const { ctx } = x;
	let owner: Expr = id('this');
	if (!ctx.isClass) {
		const handlers = [...(ctx.module.eventHandlers.get(sym.name.toLowerCase())?.values() ?? [])];
		const places = handlers.map((p) => ctx.qualified(ctx.valueName(p.name), 'procedure'));
		const first = places[0];
		if (!first) return value;
		owner =
			first.kind === 'member'
				? first.object
				: {
						kind: 'object',
						entries: handlers.map((p) => {
							const name = ctx.valueName(p.name);
							return { name, value: id(name) };
						}),
					};
	}
	return call(x.helper('hookEvents'), [owner, str(ctx.valueName(sym.name)), value]);
}
