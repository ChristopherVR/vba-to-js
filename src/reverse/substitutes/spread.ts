// Spread syntax. An array literal is `Array(...)`; one with spread items is
// `TsSupport.ArrayConcat(xs, Array(1, 2), ys)`, which joins the arrays in order. A spread
// argument is its items when the array is a literal (`f(...[1, 2])` is `f(1, 2)`); a spread of an
// array whose length is only known when it runs cannot be VBA arguments, except where the
// substitute takes the array itself (`Math.max(...xs)`, `xs.push(...ys)`, `console.log(...xs)`).
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, type Out } from '../syntax';
import { isString } from '../types';

export class SpreadWriter {
	constructor(private readonly x: ExpressionWriter) {}

	/** An array literal. */
	array(e: B.ArrayExpression): Out {
		const items = e.elements;
		if (!items.some((i) => i?.type === 'SpreadElement'))
			return atom(
				`Array(${items.map((i) => (i ? this.x.valueText(i as B.Expression) : 'Empty')).join(', ')})`,
			);
		this.x.ctx.substitute(
			e,
			'An array literal with spread items is TsSupport.ArrayConcat of its parts',
		);
		const parts: string[] = [];
		let run: string[] = [];
		const end = (): void => {
			if (run.length > 0) parts.push(`Array(${run.join(', ')})`);
			run = [];
		};
		for (const i of items) {
			if (i?.type === 'SpreadElement') {
				end();
				const from = this.x.sub.inside.inside(i.argument);
				parts.push(this.x.sub.regexps.items(from) ?? this.items(from));
			} else run.push(i ? this.x.valueText(i as B.Expression) : 'Empty');
		}
		end();
		return atom(`${this.x.ctx.generated.support.call('ArrayConcat')}(${parts.join(', ')})`);
	}

	/** What `...e` puts in an array: a string gives its characters, a Map its entries. */
	private items(e: B.Expression): string {
		const t = this.x.ctx.handwritten ? this.x.kindOf(e) : null;
		const { support } = this.x.ctx.generated;
		if (t?.dict === 'map') return `${support.call('Entries')}(${this.x.text(e)})`;
		if (isString(t)) return `${support.call('StrLetters')}(${this.x.text(e)})`;
		return this.x.sub.unknown.walked(e, this.x.text(e));
	}

	/** A spread argument as the argument texts it stands for. */
	argument(a: B.SpreadElement): string[] {
		const arg = this.x.sub.inside.inside(a.argument);
		if (arg.type === 'ArrayExpression' && !arg.elements.some((i) => i?.type === 'SpreadElement')) {
			this.x.ctx.substitute(a, 'A spread of an array literal is its items as arguments');
			return arg.elements.map((i) => (i ? this.x.text(i as B.Expression) : ''));
		}
		if (this.paramArray(a)) return [this.x.sub.regexps.items(arg) ?? this.items(arg)];
		this.x.ctx.unsupported(
			a,
			'A spread of an array whose length is only known when it runs cannot be VBA arguments: pass the array itself, or name its items',
		);
		return [`[${a.type}]`];
	}

	/** Whether the call takes the array itself in place of the spread (a support procedure that flattens it). */
	private paramArray(a: B.SpreadElement): boolean {
		return this.flattening.has(a);
	}

	/** Spread arguments a substitute passes as the array itself. */
	private readonly flattening = new WeakSet<B.Node>();

	/** Notes that what these arguments go to looks inside arrays, so a spread one is passed whole. */
	flatten(args: readonly B.Node[]): void {
		for (const a of args) if (a.type === 'SpreadElement') this.flattening.add(a);
	}
}
