// Which storage VarPtr and StrPtr ask the address of, over the whole project. An address needs a
// place that lasts as long as the variable: a local becomes a `Ref` cell, a ByRef parameter
// receives the caller's, and a ByVal parameter gets a cell over itself.
import type { Expression } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import {
	forEachStatement,
	type BoundProgram,
	type ParamSymbol,
	type VariableSymbol,
} from 'vba-interpreter/semantic';

const isZero = (e: Expression): boolean => e.kind === 'NumberLiteral' && e.value === 0;

export class AddressFacts {
	/** Locals whose storage has an address. */
	readonly cells = new Set<VariableSymbol>();
	/** ByRef parameters: the address is the caller's variable. */
	readonly refParams = new Set<ParamSymbol>();
	/** ByVal parameters and function results: the address is their own. */
	readonly own = new Set<ParamSymbol | VariableSymbol>();
	/** StrPtr calls that are only compared with 0, which need no address. */
	readonly zeroTests = new WeakSet<Expression>();
	/** The arguments of every StrPtr. */
	readonly texts: Expression[] = [];
	/** Some address is told from another one: module variables carry a name of their own. */
	uses = false;

	constructor(private readonly bound: BoundProgram) {
		const visit = (e: Expression): void => {
			if (e.kind === 'Binary' && (e.operator === '=' || e.operator === '<>')) {
				if (isZero(e.right)) this.zeroTests.add(e.left);
				if (isZero(e.left)) this.zeroTests.add(e.right);
			}
			const inv = e.kind === 'CallOrIndex' ? bound.invocation(e) : undefined;
			if (inv?.kind === 'library') {
				const { name } = inv.entry;
				const operand = inv.site.params[0]?.expression;
				if (operand && name === 'StrPtr') this.texts.push(operand);
				if (operand && (name === 'VarPtr' || (name === 'StrPtr' && !this.zeroTests.has(e))))
					this.addressed(operand);
			}
			forEachChild(e, visit as never);
		};
		for (const proc of bound.procedures())
			forEachStatement(proc.declaration.body, (s) => forEachChild(s, visit as never));
	}

	private addressed(e: Expression): void {
		this.uses = true;
		if (e.kind !== 'Name') return;
		const b = this.bound.binding(e);
		if (b?.kind === 'param' && !b.symbol.paramArray) {
			(b.symbol.passing === 'ByRef' ? this.refParams : this.own).add(b.symbol);
		} else if (b?.kind === 'result') {
			if (b.symbol.type.kind !== 'array' && b.symbol.type.kind !== 'udt') this.own.add(b.symbol);
		} else if ((b?.kind === 'variable' || b?.kind === 'implicit') && b.symbol.scope === 'local') {
			// An array has no address of its own and a record's is that of its first field.
			if (b.symbol.type.kind !== 'array' && b.symbol.type.kind !== 'udt') this.cells.add(b.symbol);
		}
	}
}
