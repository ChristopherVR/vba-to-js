// One call of a callback, written in place: the callback's parameters become locals given the
// arguments, its body is written where the call is, and a `return` stores the result and jumps
// to a label after the body (`GoTo Returned`). A callback that is not a function expression (a
// function value, a module function) is called: `f.Apply(x)` or `Double(x)`.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import type { ExitFrame } from '../frames';
import { bodyOf } from '../function-shape';
import { annotated } from '../params';
import { VARIANT, type VbaType } from '../types';
import type { InlineFunction } from './inline-callbacks';

/** A callback: called with argument texts, its result (if wanted) stored in a variable. */
export interface Callback {
	/** Writes one call; `result` is the variable its value goes to (null: dropped). */
	call(args: readonly string[], result: string | null): void;
	/** The type of what it returns, when known. */
	readonly resultType: VbaType | null;
	/** Whether it may use the last argument an array method gives: the array. */
	readonly takesArray: boolean;
}

/** A function expression written in place. */
export class InlineCallback implements Callback {
	readonly takesArray = true;
	readonly resultType: VbaType | null;

	constructor(
		private readonly x: ExpressionWriter,
		private readonly fn: InlineFunction,
		private readonly parameterTypes: readonly (VbaType | null)[],
	) {
		const t = fn.returnType?.type === 'TSTypeAnnotation' ? fn.returnType.typeAnnotation : null;
		this.resultType = t
			? x.ctx.program.typeOf(t)
			: fn.body.type !== 'BlockStatement'
				? x.kindOf(fn.body)
				: null;
	}

	call(args: readonly string[], result: string | null): void {
		const { x, fn } = this;
		const st = x.st;
		const proc = x.proc;
		proc.scoped(() => {
			const params = fn.params as B.Identifier[];
			params.forEach((p, i) => {
				const given = this.parameterTypes[i] ?? VARIANT;
				const own = p.typeAnnotation ? annotated(p, x.ctx) : given;
				// `(row: any) => row.id` over a parsed JSON value: still a Dictionary.
				const t = own.name === 'Variant' && (given.json || given.match) ? given : own;
				const asType = t.name === 'Variant' || t.list || t.missing ? 'Variant' : t.name;
				const { name, dim } = proc.localName(p.name, asType);
				if (dim) st.emit(`Dim ${name} As ${asType}`);
				const arg = args[i] ?? 'Empty';
				const value = { type: 'Identifier', name: arg } as B.Identifier;
				st.emit(
					asType === 'Variant'
						? `${x.ctx.generated.support.call('LetAny')} ${name}, ${arg}`
						: x.store(name, value, arg, t),
				);
				proc.bind(p.name, { vbaName: name, type: t, ref: false });
			});
			x.sub.lambdas.env.inlineStart(fn, params);
			if (fn.body.type !== 'BlockStatement') {
				const body = fn.body;
				if (result) st.emit(x.store(result, body, x.text(body), this.resultType));
				else for (const l of x.sub.expressionStatement(body, body)) st.emit(l);
				st.flush();
				return;
			}
			this.block(fn.body, result);
		});
	}

	/** A block body: `return` stores the result and leaves through a label after the body. */
	private block(body: B.BlockStatement, result: string | null): void {
		const { x } = this;
		const st = x.st;
		const proc = x.proc;
		const statements = bodyOf(this.fn);
		const last = statements.at(-1);
		let label: string | null = null;
		const depth = proc.loops.length;
		const frame: ExitFrame = {
			depth,
			jumpOut: () => null,
			writeReturn: (s, value) => {
				const lines: string[] = [];
				if (value && result) lines.push(x.store(result, value, x.text(value), this.resultType));
				else if (value) lines.push(...x.sub.expressionStatement(value, value));
				if (s !== last || proc.exits.at(-1) !== frame || proc.loops.length !== depth) {
					label ??= proc.names.fresh('Returned');
					lines.push(`GoTo ${label}`);
				}
				st.line(s, ...lines);
			},
		};
		proc.exits.push(frame);
		proc.callbacks++;
		try {
			st.list(body.body, false, body.loc?.end.line);
		} finally {
			proc.callbacks--;
			proc.exits.pop();
		}
		if (label) st.label(label);
	}
}

/** A callback that is a value: a module function called by name, or a function value. */
export class ValueCallback implements Callback {
	readonly takesArray: boolean;
	readonly resultType: VbaType | null = null;

	constructor(
		private readonly x: ExpressionWriter,
		/** The procedure to call (`Double`) or the function value (`f`), and how many it takes. */
		private readonly target: {
			readonly text: string;
			readonly params: number | null;
			readonly direct: boolean;
			readonly objects?: readonly number[];
		},
	) {
		this.takesArray = target.params !== null || x.functions.takesMany;
	}

	call(args: readonly string[], result: string | null): void {
		const used = this.target.params === null ? args : args.slice(0, this.target.params);
		const callee = this.target.direct ? this.target.text : `${this.target.text}.Apply`;
		if (!this.target.direct) this.x.ctx.generated.apply(used.length);
		// An object that may be undefined is Nothing for a parameter `As Shape`.
		const { objects } = this.target;
		const list = used
			.map((a, i) =>
				objects?.includes(i) ? `${this.x.ctx.generated.support.call('ObjectOf')}(${a})` : a,
			)
			.join(', ');
		const st = this.x.st;
		if (result)
			st.emit(`${this.x.ctx.generated.support.call('LetAny')} ${result}, ${callee}(${list})`);
		else st.emit(list ? `${callee} ${list}` : callee);
	}
}

/** The callback an argument stands for. */
export function callbackOf(
	x: ExpressionWriter,
	arg: B.Node,
	parameterTypes: readonly (VbaType | null)[] = [],
): Callback {
	if (
		(arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') &&
		arg.params.every((p) => p.type === 'Identifier')
	)
		return new InlineCallback(x, arg, parameterTypes);
	if (arg.type === 'Identifier') {
		const direct = x.sub.lambdas.moduleCallee(arg);
		if (direct) return new ValueCallback(x, { ...direct, direct: true });
	}
	const text = x.text(arg as B.Expression);
	return new ValueCallback(x, { text, params: null, direct: false });
}
