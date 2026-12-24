// Type tests. `typeof x` is `TsSupport.TypeOfValue(x)` ("string", "number", ...), and the usual
// comparisons are written with VBA's own tests: `typeof x === 'string'` is `VarType(x) = vbString`,
// `'boolean'` is `VarType(x) = vbBoolean`, `'undefined'` is `IsEmpty(x)`, `'object'` and
// `'function'` are `IsObject(x)`; `x === undefined` is `IsEmpty(x)`, `x == null` is
// `TsSupport.IsNullish(x)`. `x instanceof C` is `TypeOf x Is C`, and for the built-ins:
// `Array` is `IsArray`, `Map` and `Set` are a Dictionary, `Date` is `VarType(x) = vbDate`.
import type * as B from '@babel/types';
import type { CollectionKind } from '../desugar';
import type { ExpressionWriter } from '../expressions';
import { atom, binaryOut, PREC, stringOut, unaryOut, wrap, type Out } from '../syntax';
import { isExactly } from './constructor-of';

const isUndefined = (n: B.Node): boolean => n.type === 'Identifier' && n.name === 'undefined';
const isNull = (n: B.Node): boolean => n.type === 'NullLiteral';

export class TypeTests {
	constructor(private readonly x: ExpressionWriter) {}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** `typeof x` as a value. */
	typeOf(arg: B.Expression): Out {
		if (this.x.kindOf(arg)?.symbol) return stringOut('symbol');
		this.x.ctx.substitute(
			arg,
			'typeof is TsSupport.TypeOfValue, which tells "string", "number", "boolean", "undefined" and "object" (a function value is an object in VBA)',
		);
		return atom(`${this.support.call('TypeOfValue')}(${this.x.text(arg)})`);
	}

	/** `typeof x === 'string'`, `x === undefined`, `x instanceof Array`: VBA's own tests. */
	binary(e: B.BinaryExpression): Out | null {
		if (e.left.type === 'PrivateName') return null;
		if (e.operator === 'instanceof') return this.instance(e.left, e.right);
		if (!['===', '!==', '==', '!='].includes(e.operator)) return null;
		const negated = e.operator.startsWith('!');
		const strict = e.operator.length === 3;
		const not = (o: Out | null): Out | null => (o && negated ? unaryOut('Not', o) : o);
		const [a, b] = [e.left, e.right];
		const exact = isExactly(this.x, a, b, negated);
		if (exact) return exact;
		for (const [t, v] of [
			[a, b],
			[b, a],
		] as const) {
			if (t.type === 'UnaryExpression' && t.operator === 'typeof' && v.type === 'StringLiteral')
				return not(this.typeIs(t.argument, v.value));
			if (!this.x.ctx.handwritten) continue;
			if (isUndefined(v) || isNull(v)) {
				const subject = this.x.write(t);
				const may = this.x.kindOf(t)?.missing === true;
				if (this.x.isObject(t) && !may)
					return not({ text: `${wrap(subject, PREC.compare + 1)} Is Nothing`, prec: PREC.compare });
				if (strict && isUndefined(v) && !(may && this.x.isObject(t)))
					return not(atom(`IsEmpty(${subject.text})`));
				this.x.ctx.substitute(
					e,
					'A test for null or undefined is TsSupport.IsNullish: Empty, Null or Nothing',
				);
				return not(atom(`${this.support.call('IsNullish')}(${subject.text})`));
			}
		}
		return null;
	}

	/** `typeof x === kind`. */
	private typeIs(arg: B.Expression, kind: string): Out {
		const v = this.x.text(arg);
		if (this.x.kindOf(arg)?.symbol) return atom(kind === 'symbol' ? 'True' : 'False');
		switch (kind) {
			case 'symbol':
				return atom(`${this.support.call('IsSymbol')}(${v})`);
			case 'string':
				return { text: `VarType(${v}) = vbString`, prec: PREC.compare };
			case 'boolean':
				return { text: `VarType(${v}) = vbBoolean`, prec: PREC.compare };
			case 'undefined':
				return atom(`IsEmpty(${v})`);
			case 'object':
			case 'function':
				this.x.ctx.substitute(
					arg,
					`typeof ... === '${kind}' is IsObject: VBA objects, function values and class instances alike`,
				);
				return atom(`IsObject(${v})`);
			default:
				return {
					text: `${this.support.call('TypeOfValue')}(${v}) = ${stringOut(kind).text}`,
					prec: PREC.compare,
				};
		}
	}

	/** `Array.isArray(x)`: also an object of a class that extends Array. */
	isArray(e: B.Node, v: Out): Out {
		if (this.x.sub.inside.of(e)?.held.kind === 'Array') return atom('True');
		return this.orHolds('Array', v, atom(`IsArray(${v.text})`));
	}

	private orHolds(kind: CollectionKind, v: Out, test: Out): Out {
		const classes = this.x.ctx.program.collectionClasses(kind);
		if (!classes.length || !this.x.ctx.handwritten) return test;
		const names = classes.map((c) => stringOut(c).text).join(', ');
		const holds = atom(`${this.support.call('IsInstance')}(${v.text}, ${names})`);
		return binaryOut('Or', test, holds);
	}

	/** `x instanceof C`. */
	private instance(left: B.Node, right: B.Node): Out {
		const v = this.x.write(left);
		const name = right.type === 'Identifier' ? right.name : '';
		switch (name) {
			case 'Array':
				return this.isArray(left, v);
			case 'Map':
			case 'Set':
				this.x.ctx.substitute(
					right,
					`A ${name} is a Scripting.Dictionary: instanceof ${name} is TypeName(x) = "Dictionary", which an object literal (a Dictionary too) also passes`,
				);
				return this.orHolds(name, v, {
					text: `TypeName(${v.text}) = "Dictionary"`,
					prec: PREC.compare,
				});
			case 'RegExp': {
				if (!this.x.ctx.handwritten || this.x.ctx.program.classDeclaration(name)) break;
				return this.x.sub.regexps.isRegExp(v);
			}
			case 'Date':
				return { text: `VarType(${v.text}) = vbDate`, prec: PREC.compare };
			case 'Error': {
				// What a catch or a rejection gives is an Error's message.
				const t = this.x.kindOf(left);
				if (this.x.ctx.handwritten && (t?.error || t?.name === 'String')) return atom('True');
				return this.x.unsupported(
					right,
					'instanceof Error has no VBA form for this value (an Error is kept as its message): test the message',
				);
			}
			case 'Object':
				return atom(`IsObject(${v.text})`);
			case 'String':
				return { text: `VarType(${v.text}) = vbString`, prec: PREC.compare };
			default:
				break;
		}
		const classes = this.x.ctx.program.classesOf(name);
		// What was thrown need not be an object, which TypeOf asks for.
		const isAny = this.x.ctx.program.errorClass !== null && !this.x.isObject(left);
		if (classes.length > 1 || isAny)
			return atom(
				`${this.support.call('IsInstance')}(${[v.text, ...classes.map((c) => stringOut(c).text)].join(', ')})`,
			);
		return {
			text: `TypeOf ${wrap(v, PREC.compare + 1)} Is ${this.x.text(right as B.Expression)}`,
			prec: PREC.compare,
		};
	}
}
