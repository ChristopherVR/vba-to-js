// The calls of support procedures the desugaring passes write (`desugar/support-call.ts`), and the
// values they stand for: a promise, and an Error, which is its message.
import type * as B from '@babel/types';
import { supportName, type SupportCall } from '../desugar/support-call';
import type { ExpressionWriter } from '../expressions';
import { ASKS, provideAsked, provideLike, provideMethods, provideTakes } from './asked-methods';
import { classObjects } from './json';
import { proxyClass } from './proxies';
import { operand } from './value-of';
import { atom, stringOut, type Out } from '../syntax';
import { PROMISE, heldArray, typeNamed, type VbaType } from '../types';

/** Procedures that give a promise. */
const PROMISES = /^Promise(?:New|Start|Continue|Then|Last|Join|Of|Rejected)$/;
const RESULTS: Readonly<Record<string, string>> = {
	...ASKS,
	TimerStart: 'Long',
	IsPromise: 'Boolean',
	ReflectSet: 'Boolean',
	ReflectDelete: 'Boolean',
};

const isErrorType = (t: B.TSType): boolean =>
	t.type === 'TSTypeReference' &&
	t.typeName.type === 'Identifier' &&
	/^ ?Error$/.test(t.typeName.name);

export class SupportCalls {
	constructor(private readonly x: ExpressionWriter) {}

	private written(e: B.CallExpression): { name: string; args: string } | null {
		const name = supportName(e);
		if (name === null) return null;
		const args = e.arguments.map((a) => {
			if (a.type === 'SpreadElement')
				return this.x.unsupported(a, 'A spread argument has no VBA form here: name each one').text;
			return a.type === 'Identifier' && a.name === 'undefined'
				? 'Empty'
				: this.x.text((name === 'NumberOrNull' ? operand(this.x, a) : a) as B.Expression);
		});
		const { generated, options } = this.x.ctx;
		if (ASKS[name]) provideAsked(this.x);
		if (name === 'MethodOf') provideMethods(this.x);
		if (name === 'NewLike') provideLike(this.x);
		if (name === 'JsonCopy') classObjects(this.x);
		if (name === 'CallNamed') {
			provideTakes(this.x);
			generated.support.appliesAll = true;
		}
		if (name === 'TypeOfMember') generated.support.typeOf();
		if (name === 'ProxyNew') {
			const [target] = e.arguments;
			const t = target ? this.x.kindOf(target) : null;
			if (t && t.dict !== 'record' && !t.json && (t.object || t.array || t.list || t.dict))
				this.x.ctx.unsupported(
					e,
					'A Proxy has a VBA form for an object literal, a record or a function: write a class whose Property procedures do the work',
				);
			args.unshift(`New ${proxyClass(generated, options.indent)}`);
		}
		return { name: generated.support.call(name), args: args.join(', ') };
	}

	call(e: B.CallExpression): Out | null {
		const symbol = this.symbolCall(e);
		if (symbol) return symbol;
		const c = this.written(e);
		return c && atom(`${c.name}(${c.args})`);
	}

	callStatement(e: B.CallExpression): string[] | null {
		const c = this.written(e);
		return c && [`${c.name}${c.args ? ` ${c.args}` : ''}`];
	}

	resultType(e: B.CallExpression): VbaType | null {
		const name = supportName(e);
		if (name === null) return null;
		const { gives } = e as SupportCall;
		if (gives) {
			const t = this.x.ctx.program.typeOf(gives);
			return t && heldArray(t);
		}
		if (PROMISES.test(name)) return PROMISE;
		return RESULTS[name] ? typeNamed(RESULTS[name]) : null;
	}

	/** `s.toString()` of a symbol. */
	private symbolCall(e: B.CallExpression): Out | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		if (c.property.name !== 'toString' || !this.x.kindOf(c.object)?.symbol) return null;
		return this.symbolText(c.object);
	}

	/** A symbol as text: `Symbol(description)`. */
	symbolText(e: B.Expression): Out {
		return atom(`${this.x.ctx.generated.support.call('SymbolText')}(${this.x.text(e)})`);
	}

	/** `e.message` of a rejection's reason or of a value taken as an Error: the value itself. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		if (e.computed || e.property.type !== 'Identifier' || !this.x.ctx.handwritten) return null;
		if (e.property.name === 'description' && this.x.kindOf(e.object)?.symbol)
			return atom(
				`${this.x.ctx.generated.support.call('SymbolDescription')}(${this.x.text(e.object)})`,
			);
		// In a program that has errors as objects a promise is rejected with one of them.
		if (this.x.ctx.program.errorClass || !this.isError(e.object)) return null;
		if (e.property.name === 'message') return this.x.sub.library.text(e.object);
		return e.property.name === 'name' ? stringOut('Error') : null;
	}

	memberType(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		if (e.computed || e.property.type !== 'Identifier' || !this.x.ctx.handwritten) return null;
		return /^(?:message|name)$/.test(e.property.name) && this.isError(e.object)
			? typeNamed('String')
			: null;
	}

	private isError(e: B.Node): boolean {
		if (e.type === 'ParenthesizedExpression') return this.isError(e.expression);
		if (e.type === 'TSAsExpression')
			// A caught error is try.ts's.
			return this.x.kindOf(e.expression)?.name === 'String'
				? false
				: isErrorType(e.typeAnnotation) || this.isError(e.expression);
		return this.x.kindOf(e)?.error === true;
	}

	/** `new Error(message)` as a value: the message. */
	newObject(e: B.NewExpression): Out | null {
		if (!this.isNewError(e)) return null;
		this.x.ctx.substitute(e, 'An Error that is not thrown at once is its message, as text');
		const [message] = e.arguments;
		return message ? this.x.sub.library.text(message as B.Expression) : stringOut('');
	}

	isNewError(e: B.Node): boolean {
		return (
			this.x.ctx.handwritten &&
			e.type === 'NewExpression' &&
			e.callee.type === 'Identifier' &&
			/^(?:Type|Range|Syntax|Reference|Eval|URI)?Error$/.test(e.callee.name) &&
			!this.x.ctx.program.classes.has(e.callee.name.toLowerCase())
		);
	}
}
