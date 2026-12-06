// TypeScript expressions as VBA expressions. Names map back (a `Ref` cell's `.value` is the
// variable, `this.x` is `x`, `host.Range` is `Range`, a renamed library function gets its VBA
// name), operators map to VBA's (`===` is `=` or `Is`, `+` on a string is `&`, `%` is `Mod`),
// and calls go through `CallWriter`; `TypeInference` tells the types those choices depend on.
import type * as B from '@babel/types';
import { LIBRARY_OF_TS, vbaIdentifier, vbaMember } from '../bridge/names';
import { CallWriter } from './calls';
import type { ProcedureContext, VarInfo } from './context';
import { PREC, atom, binaryOut, numberOut, stringOut, unaryOut, wrap, type Out } from './syntax';
import { TypeInference } from './inference';
import type { ClassInfo } from './program-info';
import type { VbaType } from './types';

const lower = (s: string): string => s.toLowerCase();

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

export class ExpressionWriter {
	readonly calls: CallWriter;
	readonly types: TypeInference;

	constructor(readonly proc: ProcedureContext) {
		this.calls = new CallWriter(this);
		this.types = new TypeInference(this);
	}

	get ctx() {
		return this.proc.module;
	}

	/** An expression as VBA text. */
	text(e: B.Expression | B.PrivateName | B.ArgumentPlaceholder | B.SpreadElement): string {
		return this.write(e).text;
	}

	write(e: B.Node): Out {
		switch (e.type) {
			case 'NumericLiteral':
				if (!Number.isFinite(e.value))
					return this.unsupported(e, `${e.extra?.raw ?? e.value} is beyond the range of a Double`);
				return numberOut(e.value, (e.extra?.raw as string | undefined) ?? undefined);
			case 'StringLiteral':
				return stringOut(e.value);
			case 'BooleanLiteral':
				return atom(e.value ? 'True' : 'False');
			case 'NullLiteral':
				return atom('Nothing');
			case 'TemplateLiteral':
				return this.template(e);
			case 'Identifier':
				return atom(this.name(e.name));
			case 'ThisExpression':
				return atom('Me');
			case 'MemberExpression':
				return this.member(e);
			case 'CallExpression':
				return this.calls.call(e);
			case 'NewExpression':
				return this.calls.newObject(e);
			case 'UnaryExpression':
				return this.unary(e);
			case 'BinaryExpression':
			case 'LogicalExpression':
				return this.binary(e);
			case 'ParenthesizedExpression':
			case 'TSAsExpression':
			case 'TSNonNullExpression':
			case 'TSSatisfiesExpression':
			case 'TSTypeAssertion':
				return this.write(e.expression);
			case 'ConditionalExpression':
				this.ctx.semantics(
					e,
					'A conditional expression is written as IIf, which evaluates both branches',
				);
				return atom(
					`IIf(${this.text(e.test)}, ${this.text(e.consequent)}, ${this.text(e.alternate)})`,
				);
			case 'ArrayExpression':
				return atom(`Array(${e.elements.map((x) => (x ? this.text(x) : '')).join(', ')})`);
			default:
				return this.unsupported(e, `A ${e.type} has no VBA equivalent`);
		}
	}

	/** Reports `e` and writes a placeholder that does not compile in VBA. */
	unsupported(e: B.Node, message: string): Out {
		this.ctx.unsupported(e, message);
		return atom(`[${e.type}]`);
	}

	/** A name in an expression. */
	name(ts: string): string {
		const v = this.proc.lookup(ts);
		if (this.proc.resultVar === ts) return this.proc.name;
		if (v) return this.qualified(v, ts);
		if (ts === 'undefined') return 'Empty';
		const helper = this.ctx.helpers.get(ts);
		if (helper) return LIBRARY_OF_TS[helper] ?? helper;
		const from = this.ctx.imported.get(ts);
		if (from) {
			// Another module's name: qualified where this module declares the same name.
			const clash =
				this.ctx.globals.has(lower(from.name)) || this.ctx.info.functions.has(lower(from.name));
			return clash ? `${from.module}.${vbaMember(from.name)}` : vbaIdentifier(from.name);
		}
		const ns = this.ctx.namespaces.get(ts);
		return ns ?? vbaIdentifier(ts);
	}

	/** A variable's VBA name; a field shadowed by a local is `Me.field`. */
	private qualified(v: VarInfo, ts: string): string {
		return v.vbaName || vbaIdentifier(ts);
	}

	private template(e: B.TemplateLiteral): Out {
		const parts: Out[] = [];
		e.quasis.forEach((q, i) => {
			const text = q.value.cooked ?? q.value.raw;
			if (text) parts.push(stringOut(text));
			const x = e.expressions[i];
			if (x) parts.push(this.write(x));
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

	private member(e: B.MemberExpression | B.OptionalMemberExpression): Out {
		if (e.computed) return this.index(e);
		const prop = e.property.type === 'Identifier' ? e.property.name : this.text(e.property);
		const o = e.object;
		if (o.type === 'Identifier') {
			const v = this.proc.lookup(o.name);
			if (v?.ref && prop === 'value') return atom(this.name(o.name));
			if (this.proc.withs.at(-1) === o.name) return atom(`.${vbaMember(prop)}`);
			if (this.ctx.hosts.has(o.name)) return atom(vbaIdentifier(prop));
			const ns = this.ctx.namespaces.get(o.name);
			if (ns) return atom(`${ns}.${vbaMember(prop)}`);
			const members = this.ctx.program.enums.get(lower(o.name));
			if (members && !v) {
				const ambiguous =
					(this.ctx.program.enumMembers.get(lower(prop)) ?? 0) > 1 || this.proc.lookup(prop);
				return atom(
					ambiguous ? `${vbaIdentifier(o.name)}.${vbaMember(prop)}` : vbaIdentifier(prop),
				);
			}
		}
		if (o.type === 'ThisExpression') {
			const local = this.proc.locals.get(lower(prop));
			if (local?.isStatic) return atom(local.vbaName);
			const shadowed = local !== undefined;
			return atom(shadowed ? `Me.${vbaMember(prop)}` : vbaIdentifier(prop));
		}
		return atom(`${wrap(this.write(o), PREC.atom)}.${vbaMember(prop)}`);
	}

	/** `a[i][j]` is `a(i, j)`: nested indexes of a translated array are one multi-index. */
	private index(e: B.MemberExpression | B.OptionalMemberExpression): Out {
		const indices: string[] = [];
		let base: B.Expression = e;
		while (
			(base.type === 'MemberExpression' || base.type === 'OptionalMemberExpression') &&
			base.computed
		) {
			indices.unshift(this.text(base.property));
			base = base.object;
		}
		return atom(`${wrap(this.write(base), PREC.atom)}(${indices.join(', ')})`);
	}

	private unary(e: B.UnaryExpression): Out {
		switch (e.operator) {
			case '-':
				return unaryOut('-', this.write(e.argument));
			case '+':
				return this.write(e.argument);
			case '!':
			case '~':
				return unaryOut('Not', this.write(e.argument));
			case 'void':
				return atom('Empty');
			default:
				return this.unsupported(e, `The ${e.operator} operator has no VBA equivalent`);
		}
	}

	private binary(e: B.BinaryExpression | B.LogicalExpression): Out {
		if (e.left.type === 'PrivateName')
			return this.unsupported(e, 'Private names have no VBA equivalent');
		const l = this.write(e.left);
		const r = this.write(e.right);
		switch (e.operator) {
			case '+':
				return binaryOut(this.isString(e.left) || this.isString(e.right) ? '&' : '+', l, r);
			case '===':
			case '==':
			case '!==':
			case '!=': {
				const negated = e.operator.startsWith('!');
				const bool = (n: B.Node): boolean => this.kindOf(n)?.name === 'Boolean';
				if (negated && bool(e.left) && bool(e.right)) return binaryOut('Xor', l, r);
				const typeOf = this.typeNameTest(e.left, e.right);
				if (typeOf) return negated ? unaryOut('Not', typeOf) : typeOf;
				if (this.isObject(e.left) || this.isObject(e.right)) {
					const is = binaryOut('Is', l, r);
					return negated ? unaryOut('Not', is) : is;
				}
				return binaryOut(negated ? '<>' : '=', l, r);
			}
			case 'instanceof':
				return { text: `TypeOf ${wrap(l, PREC.compare + 1)} Is ${r.text}`, prec: PREC.compare };
			default: {
				const op = BINARY[e.operator];
				if (!op) return this.unsupported(e, `The ${e.operator} operator has no VBA equivalent`);
				return binaryOut(op, l, r);
			}
		}
	}

	/** `TypeName(x) === 'Range'` for a class name: the translator's `TypeOf x Is Range`. */
	private typeNameTest(l: B.Node, r: B.Node): Out | null {
		if (
			l.type !== 'CallExpression' ||
			this.calls.helperName(l.callee) !== 'TypeName' ||
			r.type !== 'StringLiteral'
		)
			return null;
		const arg = l.arguments[0];
		if (!arg || !/^[A-Za-z]\w*$/.test(r.value) || NOT_CLASSES.has(r.value)) return null;
		return {
			text: `TypeOf ${wrap(this.write(arg), PREC.compare + 1)} Is ${r.value}`,
			prec: PREC.compare,
		};
	}

	/** Whether an expression is a string, as far as the types tell. */
	isString(e: B.Node): boolean {
		return this.types.isString(e);
	}

	/** Whether an expression is an object reference (so `=` is `Is` and a store is `Set`). */
	isObject(e: B.Node): boolean {
		return this.types.isObject(e);
	}

	/** The VBA type of an expression, when the declarations tell it; null when unknown. */
	kindOf(e: B.Node): VbaType | null {
		return this.types.kindOf(e);
	}

	/** The class of an object expression, when its type names one of the program. */
	classOf(e: B.Node): ClassInfo | null {
		return this.types.classOf(e);
	}
}
