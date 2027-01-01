// Errors that are objects (desugar/errors.ts). `throw e` is `TsSupport.ThrowValue e`, which keeps
// the value and raises an error with the message of it; the handler asks `TsSupport.TakeThrown` for
// the value, and makes an error object when VBA itself (or `Err.Raise`) raised the error:
//
//   Catch1:
//       eMessage = Err.Description
//       If Not TsSupport.TakeThrown(e, Err.Number, Err.Source, eMessage) Then Set e = NewTsError(eMessage)
//       Resume Caught1
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, stringOut, type Out } from '../syntax';
import { typeNamed, VARIANT } from '../types';

/** The variables an error waits in while a `finally` runs. */
export interface Waiting {
	readonly value: string;
	readonly isThrown: string;
}

export class ThrownValues {
	/** The number of the error each catch variable came with, by VBA name, to throw it again. */
	private readonly numbers = new Map<string, string>();

	constructor(
		private readonly x: ExpressionWriter,
		private readonly declare: (base: string, type: string) => string,
	) {}

	/** Whether the program has errors as objects. */
	get used(): boolean {
		return this.x.ctx.handwritten && this.x.ctx.program.errorClass !== null;
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** `(e as { code: number }).code`: the value may be a Dictionary or an object of a class. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		let { object } = e;
		while (object.type === 'ParenthesizedExpression') object = object.expression;
		if (!this.x.ctx.handwritten || object.type !== 'TSAsExpression') return null;
		if (e.computed || e.property.type !== 'Identifier') return null;
		const own = this.x.kindOf(object.expression);
		const isKnown = own && (own.name !== 'Variant' || own.dict || own.list || own.base || own.json);
		if (isKnown || this.x.ctx.program.typeOf(object.typeAnnotation)?.dict !== 'record') return null;
		const key = stringOut(e.property.name).text;
		return atom(`${this.support.call('MemberOf')}(${this.x.text(object.expression)}, ${key})`);
	}

	/** `throw value`. */
	throwStatement(s: B.ThrowStatement): void {
		const v = s.argument;
		this.x.ctx.substituteOnce(
			s,
			'throw is TsSupport.ThrowValue: an error (number vbObjectError + 513) whose Source is the class and whose Description is the message; catch gets the object itself',
		);
		const again =
			v.type === 'Identifier' ? this.numbers.get(this.x.proc.lookup(v.name)?.vbaName ?? '') : null;
		const value = this.x.text(v);
		this.x.st.line(s, `${this.support.call('ThrowValue')} ${value}${again ? `, ${again}` : ''}`);
	}

	/** Gives the catch variable what was thrown. */
	take(param: B.Identifier, body: B.BlockStatement): void {
		const { st, proc } = this.x;
		const name = this.declare(param.name, 'Variant');
		const message = this.declare(`${param.name}Message`, 'String');
		let number = 'Err.Number';
		if (this.throwsAgain(param.name, body)) {
			number = this.declare(`${param.name}Number`, 'Long');
			st.emit(`${number} = Err.Number`);
			this.numbers.set(name, number);
		}
		st.emit(`${message} = Err.Description`);
		const { type, range } = this.x.ctx.program.errorKinds;
		if (type ?? range) {
			const caught = `${this.support.call('CaughtError')}(${number}, ${message})`;
			this.takeOr(name, number, message, caught);
		} else {
			const made = this.x.text({
				type: 'NewExpression',
				callee: { type: 'Identifier', name: this.x.ctx.program.errorClass },
				arguments: [this.x.alias(message, typeNamed('String'))],
				loc: null,
			} as unknown as B.NewExpression);
			this.takeOr(name, number, message, made);
		}
		proc.bind(param.name, { vbaName: name, type: VARIANT, ref: false });
	}

	/** Gives the variable the value thrown, or `made` for an error that VBA raised. */
	private takeOr(name: string, number: string, message: string, made: string): void {
		const take = this.support.call('TakeThrown');
		this.x.st.emit(
			`If Not ${take}(${name}, ${number}, Err.Source, ${message}) Then Set ${name} = ${made}`,
		);
	}

	/** Keeps the value of an error that waits for a `finally`. */
	wait(): Waiting {
		return {
			value: this.declare('errValue', 'Variant'),
			isThrown: this.declare('errThrown', 'Boolean'),
		};
	}

	save({ value, isThrown }: Waiting): void {
		this.x.st.emit(
			`${isThrown} = ${this.support.call('TakeThrown')}(${value}, Err.Number, Err.Source, Err.Description)`,
		);
	}

	again({ value, isThrown }: Waiting, pending: string, number: string): void {
		this.x.st.emit(
			`If ${pending} And ${isThrown} Then ${this.support.call('ThrowValue')} ${value}, ${number}`,
		);
	}

	private throwsAgain(name: string, body: B.Node): boolean {
		const inside = (n: unknown): boolean => {
			if (typeof n !== 'object' || n === null) return false;
			if (Array.isArray(n)) return n.some(inside);
			const node = n as B.Node;
			if (node.type === 'ThrowStatement' && node.argument.type === 'Identifier')
				return node.argument.name === name;
			return Object.entries(node).some(([key, value]) => key !== 'loc' && inside(value));
		};
		return inside(body);
	}
}
