// Operators on the way back: `===` is `=` (or `Is` for objects, `Xor` for two Booleans that
// differ), `+` on a string is `&`, `%` is `Mod`, `**` is `^`, `!` is `Not`, a template literal is
// `&` concatenation. Operators VBA lacks (`??`, `typeof`, `in`, shifts, `&&` whose right side must
// not run) go to the substitutes.
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import { PREC, atom, binaryOut, stringOut, unaryOut, wrap, type Out } from './syntax';

/** What `TypeName` gives for values that are not objects: not a `TypeOf` test. */
const NOT_CLASSES = new Set(
	'Empty Null Nothing Error Unknown Object Variant Boolean Byte Integer Long LongLong LongPtr Single Double Currency Decimal Date String'.split(
		' ',
	),
);

/** JavaScript binary operators and their VBA spelling (`===` and `+` are decided per use). */
const BINARY: Readonly<Record<string, string>> = {
	'-': '-',
	'*': '*',
	'/': '/',
	'%': 'Mod',
	'**': '^',
	'<': '<',
	'<=': '<=',
	'>': '>',
	'>=': '>=',
	'&': 'And',
	'|': 'Or',
	'^': 'Xor',
	'&&': 'And',
	'||': 'Or',
};

export class OperatorWriter {
	constructor(private readonly x: ExpressionWriter) {}

	template(e: B.TemplateLiteral): Out {
		const parts: Out[] = [];
		e.quasis.forEach((q, i) => {
			const text = q.value.cooked ?? q.value.raw;
			if (text) parts.push(stringOut(text));
			const x = e.expressions[i];
			if (x) parts.push(this.x.sub.library.templatePart(x as B.Expression));
		});
		if (parts.length === 0) return atom('""');
		if (parts.length === 1) {
			const only = parts[0] as Out;
			return e.expressions.length === 1 && e.quasis.every((q) => !q.value.raw)
				? atom(`CStr(${only.text})`)
				: only;
		}
		return parts.slice(1).reduce((acc, p) => binaryOut('&', acc, p), parts[0] as Out);
	}

	unary(e: B.UnaryExpression): Out {
		switch (e.operator) {
			case '-':
				return unaryOut('-', this.x.write(e.argument));
			case '+':
				return this.x.write(e.argument);
			case '!':
				return unaryOut('Not', this.x.sub.conditional.truthy(e.argument));
			case '~':
				return unaryOut('Not', this.x.write(e.argument));
			case 'void':
				return atom('Empty');
			default:
				return this.x.sub.unary(e);
		}
	}

	binary(e: B.BinaryExpression | B.LogicalExpression): Out {
		if (e.left.type === 'PrivateName')
			return this.x.unsupported(
				e,
				'A #private name has no VBA form: use a Private field of the class instead',
			);
		const substituted = this.x.sub.binary(e);
		if (substituted) return substituted;
		const l = this.x.write(e.left);
		const r = this.x.write(e.right);
		if (e.operator === '%' && this.x.ctx.handwritten) {
			this.x.ctx.substitute(
				e,
				'Remainder uses Double arithmetic. A zero divisor raises a VBA error',
			);
			const fn = this.x.ctx.generated.support.call('JsRemainder');
			return atom(`${fn}(${l.text}, ${r.text})`);
		}
		switch (e.operator) {
			case '+':
				return binaryOut(this.x.isString(e.left) || this.x.isString(e.right) ? '&' : '+', l, r);
			case '===':
			case '==':
			case '!==':
			case '!=': {
				const negated = e.operator.startsWith('!');
				const bool = (n: B.Node): boolean => this.x.kindOf(n)?.name === 'Boolean';
				if (negated && bool(e.left) && bool(e.right)) return binaryOut('Xor', l, r);
				const typeOf = this.typeNameTest(e.left, e.right);
				if (typeOf) return negated ? unaryOut('Not', typeOf) : typeOf;
				if (this.x.isObject(e.left) || this.x.isObject(e.right)) {
					const is = binaryOut('Is', l, r);
					return negated ? unaryOut('Not', is) : is;
				}
				return binaryOut(negated ? '<>' : '=', l, r);
			}
			case 'instanceof':
				return { text: `TypeOf ${wrap(l, PREC.compare + 1)} Is ${r.text}`, prec: PREC.compare };
			default: {
				const op = BINARY[e.operator];
				if (!op) return this.x.sub.operator(e, l, r);
				return binaryOut(op, l, r);
			}
		}
	}

	/** `TypeName(x) === 'Range'` for a class name: the translator's `TypeOf x Is Range`. */
	private typeNameTest(l: B.Node, r: B.Node): Out | null {
		if (
			l.type !== 'CallExpression' ||
			this.x.calls.helperName(l.callee) !== 'TypeName' ||
			r.type !== 'StringLiteral'
		)
			return null;
		const arg = l.arguments[0];
		if (!arg || !/^[A-Za-z]\w*$/.test(r.value) || NOT_CLASSES.has(r.value)) return null;
		return {
			text: `TypeOf ${wrap(this.x.write(arg), PREC.compare + 1)} Is ${r.value}`,
			prec: PREC.compare,
		};
	}
}
