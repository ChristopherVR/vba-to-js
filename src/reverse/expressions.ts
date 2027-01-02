// TypeScript expressions as VBA expressions. Names map back (a `Ref` cell's `.value` is the
// variable, `this.x` is `x`, `host.Range` is `Range`, a renamed library function gets its VBA
// name), operators map to VBA's (`===` is `=` or `Is`, `+` on a string is `&`, `%` is `Mod`),
// and calls go through `CallWriter`; `TypeInference` tells the types those choices depend on.
//
// An expression VBA has no operator for (`a ?? b`, `c ? x : y` with side effects, `xs.map(f)`, a
// closure) is a substitute: it writes the statements it needs before the statement being
// written (`before`), into the procedure's prelude, and stands for a temporary.
import type * as B from '@babel/types';
import { vbaMember } from '../bridge/names';
import { vbaIdentifier } from './own-names';
import { CallWriter } from './calls';
import type { ProcedureContext } from './context';
import { TypeInference } from './inference';
import { mayGiveEmpty } from './loose-results';
import { MemberWriter } from './members';
import { OperatorWriter } from './operators';
import { OperandOrder } from './order';
import type { ProgramFunctions } from './order/functions';
import type { ClassInfo } from './program-info';
import type { StatementWriter } from './statements';
import { Substitutes } from './substitutes/index';
import { bare } from './substitutes/bare';
import { atom, beyondWindows, isCall, numberOut, PREC, stringOut, wrap, type Out } from './syntax';
import { VARIANT, type VbaType } from './types';
import { isPlainValue } from './vba-types';

const lower = (s: string): string => s.toLowerCase();

/** Whether a look for a key may find nothing: `m[k]`, or what is said to be undefined at times. */
const mayLack = (e: B.Node): boolean =>
	e.type === 'TSAsExpression'
		? mayLack(e.expression) ||
			(e.typeAnnotation.type === 'TSUnionType' &&
				e.typeAnnotation.types.some((t) => t.type === 'TSUndefinedKeyword'))
		: (e.type === 'MemberExpression' && e.computed) ||
			(e.type === 'TSNonNullExpression' && mayLack(e.expression));

/** Whether a text is one look for a key that may not be there, and nothing after it. */
function isLookup(text: string): boolean {
	const head = /^\w+\.(?:DictGet|GetMember)\(/.exec(text)?.[0];
	if (!head) return false;
	const rest = text.slice(head.length).replace(/"[^"]*"/g, '');
	let depth = 1;
	for (let i = 0; i < rest.length; i++) {
		if (rest[i] === '(') depth++;
		else if (rest[i] === ')' && --depth === 0) return i === rest.length - 1;
	}
	return false;
}

const hex = (c: string): string => c.charCodeAt(0).toString(16).padStart(4, '0');

export class ExpressionWriter {
	readonly calls: CallWriter;
	readonly types: TypeInference;
	readonly members: MemberWriter;
	readonly operators: OperatorWriter;
	readonly sub: Substitutes;
	/** Keeps operands in the order TypeScript evaluates them. */
	readonly order = new OperandOrder(this);
	/** The names of the temporaries made here, which are stored to once. */
	readonly temps = new Set<string>();
	/** Set while an expression is written only to learn its text (nothing it needs is kept). */
	probing = false;

	constructor(
		readonly proc: ProcedureContext,
		readonly st: StatementWriter,
	) {
		this.calls = new CallWriter(this);
		this.types = new TypeInference(this);
		this.members = new MemberWriter(this);
		this.operators = new OperatorWriter(this);
		this.sub = new Substitutes(this);
	}

	get ctx() {
		return this.proc.module;
	}

	/** An expression as VBA text. */
	text(e: B.Expression | B.PrivateName | B.ArgumentPlaceholder | B.SpreadElement): string {
		return this.write(e).text;
	}

	write(e: B.Node): Out {
		return this.order.record(e, () => this.order.run(e, (n) => this.written(n)));
	}

	/** What the functions of the program do. */
	get functions(): ProgramFunctions {
		return this.ctx.program.functions;
	}

	/** A text of the program; one with many characters that a module may not hold is escaped. */
	literal(value: string): Out {
		const plain = stringOut(value, !this.ctx.handwritten);
		if (!this.ctx.handwritten || value.split('').filter(beyondWindows).length < 6) return plain;
		const text = value
			.split('')
			.map((c) => (c === '\\' ? '\\\\' : c < ' ' || c > '~' ? `\\u${hex(c)}` : c));
		return atom(`${this.ctx.generated.support.call('Unescape')}(${stringOut(text.join('')).text})`);
	}

	private written(e: B.Node): Out {
		switch (e.type) {
			case 'NumericLiteral':
				if (!Number.isFinite(e.value))
					return this.unsupported(e, `${e.extra?.raw ?? e.value} is beyond the range of a Double`);
				return numberOut(e.value, (e.extra?.raw as string | undefined) ?? undefined);
			case 'StringLiteral':
				return this.literal(e.value);
			case 'BooleanLiteral':
				return atom(e.value ? 'True' : 'False');
			case 'NullLiteral':
				return atom('Nothing');
			case 'TemplateLiteral':
				return this.operators.template(e);
			case 'Identifier':
				return this.identifier(e);
			case 'ThisExpression':
				return atom('Me');
			case 'MemberExpression':
				return this.members.member(e);
			case 'CallExpression':
				return this.calls.call(e);
			case 'NewExpression':
				return this.calls.newObject(e);
			case 'UnaryExpression':
				return this.operators.unary(e);
			case 'BinaryExpression':
			case 'LogicalExpression':
				return this.operators.binary(e);
			case 'ParenthesizedExpression':
			case 'TSAsExpression':
			case 'TSNonNullExpression':
			case 'TSSatisfiesExpression':
			case 'TSTypeAssertion':
			case 'TSInstantiationExpression':
				return this.write(e.expression);
			case 'ArrayExpression':
				return this.sub.spread.array(e);
			default:
				return this.sub.expression(e);
		}
	}

	/** Reports `e` and writes a placeholder that does not compile in VBA. */
	unsupported(e: B.Node, message: string): Out {
		this.ctx.unsupported(e, message);
		return atom(`[${e.type}]`);
	}

	private identifier(e: B.Identifier): Out {
		return this.sub.lambdas.functionValue(e) ?? atom(this.name(e.name));
	}

	/** A name in an expression. */
	name(ts: string): string {
		const v = this.proc.lookup(ts);
		if (this.proc.resultVar === ts) return this.proc.name;
		if (v && this.proc.qualifiedGlobals.has(lower(ts)) && this.ctx.globals.get(lower(ts)) === v)
			return `${this.ctx.info.name}.${vbaMember(ts)}`;
		if (v) return v.vbaName || vbaIdentifier(ts);
		if (ts === 'undefined') return 'Empty';
		const helper = this.ctx.helpers.get(ts);
		if (helper === 'NullString') return 'vbNullString';
		if (helper) return this.calls.helperTarget(ts, helper);
		const from = this.ctx.imported.get(ts);
		if (from) {
			// A class is a module of its own in VBA, not a member of the file's.
			if (this.ctx.handwritten && this.ctx.program.classes.has(lower(from.name)))
				return vbaIdentifier(from.name);
			// In VBA, even a local declared later can capture an unqualified imported name.
			const needsQualifier =
				this.ctx.handwritten ||
				this.ctx.isDocumentModule(from.module) ||
				from.name !== ts ||
				this.ctx.globals.has(lower(from.name)) ||
				this.ctx.info.functions.has(lower(from.name));
			return needsQualifier ? `${from.module}.${vbaMember(from.name)}` : vbaIdentifier(from.name);
		}
		const ns = this.ctx.namespaces.get(ts);
		return ns ?? vbaIdentifier(ts);
	}

	/**
	 * Writes statements a substitute needs before the statement being written: `body` writes
	 * them with the ordinary writers, and they go into the procedure's prelude.
	 */
	before(body: () => void): void {
		const lines = this.st.w.capture(() => {
			body();
			this.st.flush();
		});
		if (!this.probing) this.proc.prelude.push(...lines);
	}

	/** An expression's text, without keeping anything it needs written (for comparisons). */
	probe(e: B.Node): string {
		const { prelude } = this.proc;
		// (What is written on trial may write out what waits.)
		this.proc.prelude = [];
		const reported = this.ctx.bag.items.length;
		const was = this.probing;
		// (What is declared in lines that nobody keeps is not declared.)
		const forget = this.proc.mark();
		const leave = this.sub.lambdas.env.mark();
		this.probing = true;
		let text = '';
		try {
			this.st.w.capture(() => {
				text = this.write(e).text;
			});
		} finally {
			this.probing = was;
			forget();
			leave();
			this.proc.prelude = prelude;
			this.ctx.bag.items.length = reported;
		}
		return text;
	}

	/**
	 * A TypeScript identifier that stands for VBA text (a temporary), for building the nodes a
	 * substitute writes with the ordinary writers (`v.b` of `a?.b` once `a` is in `v`).
	 */
	alias(vbaName: string, type: VbaType | null): B.Identifier {
		const name = ` alias${++this.aliases}`;
		this.proc.bind(name, { vbaName, type: type ?? VARIANT, ref: false });
		return { type: 'Identifier', name } as B.Identifier;
	}

	private aliases = 0;
	private readonly origins = new Map<string, B.Expression>();

	/** Says where the value of an alias was read, for an array that is changed there. */
	comesFrom(alias: B.Identifier, e: B.Expression): B.Identifier {
		this.origins.set(alias.name, e);
		return alias;
	}

	/** Where the value of an alias was read. */
	origin(e: B.Node): B.Expression | undefined {
		const at = bare(e);
		return at.type === 'Identifier' ? this.origins.get(at.name) : undefined;
	}

	/**
	 * What an item is read from: a call without arguments keeps its parentheses, `take()("v")`, since
	 * `take("v")` hands "v" to an optional parameter.
	 */
	keyed(e: B.Expression): string {
		const text = wrap(this.write(e), PREC.atom);
		return `${text}${this.isBareCall(e, text) ? '()' : ''}`;
	}

	/**
	 * `()` for what is read before its item is: `Opt()(1)` and `shelf.Names()(0)`. `Opt(1)` hands 1 to
	 * an optional parameter, and `shelf.Names(0)` through an interface raises error 451.
	 */
	gap(e: B.Node, text: string): string {
		if (this.ctx.handwritten || !/^(?:.*\.)?(?:[A-Za-z_]\w*|\[\w+\])$/s.test(text)) return '';
		const at = bare(e);
		const isCall = at.type === 'CallExpression';
		if (isCall && (at.arguments.length || this.calls.helperName(at.callee))) return '';
		const m = isCall ? bare(at.callee) : at;
		if (m.type !== 'MemberExpression' || m.computed || m.property.type !== 'Identifier')
			return isCall ? '()' : '';
		const name = m.property.name.replace(/^get_/, '').toLowerCase();
		// (`i.value` is the variable i, where it is held for a ByRef parameter.)
		if (!text.toLowerCase().endsWith(`.${name.replace(/^.*\$(?=.)/, '')}`))
			return isCall ? '()' : '';
		let of: B.Node = bare(m.object);
		if (of.type === 'CallExpression' && this.calls.helperName(of.callee) === 'vbRequireObject')
			of = of.arguments[0] ?? of;
		const t = of.type === 'ThisExpression' ? null : this.kindOf(of);
		const cls = t?.object ? this.ctx.program.classes.get(t.name.toLowerCase()) : undefined;
		const member = cls?.members.get(name);
		// (A property that waits is a method of an interface, and has no parameters as it has here.)
		const gives = member?.type?.object && !member.type.array;
		if (isCall && gives && member.isBare) return '';
		if (member?.kind !== 'property') return isCall ? '()' : '';
		// (`box.Kids("k")` is the item of the Collection it gives.)
		return gives && (!member.takes || member.isBare) ? '' : '()';
	}

	/** Whether a text is a call that is written without parentheses. */
	isBareCall(e: B.Node, text: string): boolean {
		return (
			this.ctx.handwritten &&
			/^(?:Optional)?CallExpression$/.test(bare(e).type) &&
			/^(?:.*\.)?(?:[A-Za-z_]\w*|\[\w+\])$/s.test(text) &&
			!this.proc.isLocal(text) &&
			// (`m.set(1, 2)` is the parameter m.)
			this.proc.lookup(text)?.vbaName !== text
		);
	}

	/** A temporary variable of a type (Variant when unknown), declared in the prelude. */
	temp(base: string, type: VbaType | null): string {
		const t = type && !type.array && !type.list && !type.dict && !type.callable ? type.name : null;
		const as = type?.missing ? 'Variant' : (t ?? (type?.object ? 'Object' : 'Variant'));
		const name = this.proc.temp(base, as);
		this.temps.add(name);
		this.before(() => this.st.w.line(`Dim ${name} As ${as}`));
		return name;
	}

	/**
	 * A statement that stores `value` in `target`: `Set` for an object, a plain store for a value,
	 * and the support module's `LetAny` when the type does not tell which.
	 */
	store(target: string, value: B.Node, text: string, type: VbaType | null = null): string {
		const t = type ?? this.kindOf(value);
		const object = !!t?.object && !t.array && !t.list;
		const missing = object && this.mayMiss(value, t);
		if (bare(value).type === 'NullLiteral') return `Set ${target} = ${text}`;
		if (object && !missing) return `Set ${target} = ${this.setValue(target, value, text)}`;
		// A variable or field for an object cannot hold Empty; a Dictionary's item can.
		if (missing && type && !type.missing && !target.endsWith(')'))
			return `Set ${target} = ${this.setValue(target, value, text)}`;
		const nullable = this.ctx.handwritten && !!this.kindOf(value)?.nullable;
		if (!missing && !nullable && t && (t.name !== 'Variant' || t.list || t.array || t.big || t.nan))
			return `${target} = ${text}`;
		// (`Set x = "text"` does not compile, though it would never run.)
		if (this.ctx.handwritten && this.isSurelyPlain(value)) return `${target} = ${text}`;
		// A local declared with a type of its own takes a plain store (LetAny needs a Variant).
		const as = /^[A-Za-z_]\w*$/.test(target) ? this.proc.declaredAs(target) : undefined;
		if (as === 'Object' || (as !== undefined && this.ctx.program.classes.has(as.toLowerCase())))
			return `Set ${target} = ${this.setValue(target, value, text)}`;
		if (as && !/^Variant(?:\[\])?$/.test(as)) return `${target} = ${text}`;
		if (/^[A-Za-z_]\w*$/.test(target) && !this.isOwnProperty(target))
			return `${this.ctx.generated.support.call('LetAny')} ${target}, ${text}`;
		// A field or a Dictionary item: passed ByRef it would be a copy, so the test is written here.
		let v = text;
		// `box.take` of a call without arguments is run each time it is read.
		const runs = value.type === 'CallExpression' || value.type === 'OptionalCallExpression';
		if (
			(runs || !/^[A-Za-z_][\w.]*$/.test(text)) &&
			!/^"[^"]*"$/.test(text) &&
			!/^-?[\d.]+$/.test(text)
		) {
			v = this.temp('value', null);
			this.before(() => this.st.emit(`${this.ctx.generated.support.call('LetAny')} ${v}, ${text}`));
		}
		return `If IsObject(${v}) Then Set ${target} = ${v} Else ${target} = ${v}`;
	}

	/**
	 * What `Set target` stores. VBA raises error 450 for `Set env.item = list(i)`, a Variant field of
	 * another object that gets an item of an array in a Variant: a function gives the item then.
	 */
	private setValue(target: string, value: B.Node, text: string): string {
		const at = bare(value);
		if (this.ctx.handwritten && at.type === 'Identifier' && at.name === 'undefined')
			return 'Nothing';
		// (`t = t?.kids.get(c)`: the temporary is Empty where a value before ?. is missing.)
		const isChain = /^Optional(?:Member|Call)Expression$/.test(at.type);
		if (this.ctx.handwritten && isChain && this.proc.declaredAs(text) === 'Variant')
			return `${this.ctx.generated.support.call('ObjectOf')}(${text})`;
		const isItem = at.type === 'MemberExpression' && at.computed && text.endsWith(')');
		if (this.ctx.handwritten && isItem && /^\w+\./.test(target) && !target.endsWith(')'))
			if (!this.kindOf(at.object)?.dict && !/^\w*Support\./.test(text))
				return `${this.ctx.generated.support.call('ObjectOf')}(${text})`;
		return this.asObject(value, atom(text)).text;
	}

	/** Whether a value is text, a number, a boolean or undefined, and never an object or null. */
	private isSurelyPlain(e: B.Node): boolean {
		const at = bare(e);
		if (at.type === 'Identifier' && at.name === 'undefined') return true;
		const t = this.kindOf(at);
		return !!t && !t.nul && !t.nullable && !t.missing && !t.nan && isPlainValue(t);
	}

	/** Whether a value that is an object may be undefined, which is Empty and no object. */
	private mayMiss(e: B.Node, t: VbaType | null = this.kindOf(e)): boolean {
		if (!this.ctx.handwritten) return false;
		if (e.type === 'Identifier' && e.name === 'undefined') return true;
		if (/^Optional(?:Member|Call)Expression$/.test(bare(e).type)) return true;
		if (e.type === 'ConditionalExpression')
			return this.mayMiss(e.consequent) || this.mayMiss(e.alternate);
		return !!t?.missing || !!this.kindOf(e)?.missing;
	}

	/** The text of a value that is kept or shown: undefined, not Nothing, for an object left out. */
	valueText(e: B.Expression): string {
		const text = this.text(e);
		if (!this.ctx.handwritten || !this.kindOf(e)?.undef) return text;
		return `${this.ctx.generated.support.call('OrUndefined')}(${text})`;
	}

	/** An object where VBA wants one: Nothing for one that is undefined. */
	asObject(e: B.Node, out: Out): Out {
		// (A parameter `s?: Shape` is a Variant, which is Empty when it is left out.)
		const t = this.ctx.handwritten && e.type === 'Identifier' ? this.kindOf(e) : null;
		const isHeld = t?.name === 'Variant' && !!t.base && !t.list;
		const isObject = this.isObject(e) || e.type === 'ConditionalExpression';
		// (`heap.pop()` of a generic class gives a record in a Variant, which may be undefined.)
		const at = bare(e);
		const isCall = at.type === 'CallExpression' || at.type === 'OptionalCallExpression';
		const of = this.ctx.handwritten && isCall ? this.kindOf(at) : null;
		const isOpen = of?.name === 'Variant' && !!of.dict && !of.list && !of.array;
		// (`m[k] as Rule | undefined`: what a key that is not there gives is Empty.)
		const isFound = this.ctx.handwritten && mayLack(e) && isLookup(out.text);
		// (A call of which nothing is known.)
		const isUnknown =
			this.ctx.handwritten &&
			isCall &&
			!of &&
			(/^\w*Support\.(?!New)/.test(out.text) || this.proc.declaredAs(out.text) === 'Variant');
		// (A class may give less than its interface says.)
		const isLess =
			this.ctx.handwritten && mayGiveEmpty(this.ctx.program, (o) => this.classOf(o), at);
		const isSure = !isHeld && !isOpen && !isFound && !isUnknown && !isLess;
		if (isSure && !(isObject && this.mayMiss(e))) return out;
		return atom(`${this.ctx.generated.support.call('ObjectOf')}(${out.text})`);
	}

	/** Whether a text is a variable, which gives its value again: a bare name may also be a call. */
	isVariable(e: B.Expression, text: string): boolean {
		if (!/^[A-Za-z_]\w*$/.test(text)) return false;
		if (this.ctx.handwritten && this.isOwnProperty(text)) return false;
		return !isCall(e) || this.proc.declaredAs(text) !== undefined;
	}

	/** Whether a bare name is a property of the class, whose value is no variable to pass ByRef. */
	private isOwnProperty(name: string): boolean {
		const key = name.toLowerCase();
		const member = this.ctx.info.cls?.members.get(key);
		return member?.kind === 'property' && !this.proc.locals.has(key);
	}

	/** Whether an expression is a string, as far as the types tell. */
	isString(e: B.Node): boolean {
		return this.types.isString(e);
	}

	/** Whether an expression is an array. */
	isArray(e: B.Node): boolean {
		return this.types.isArray(e);
	}

	/** Whether an expression is an object reference (so `=` is `Is` and a store is `Set`). */
	isObject(e: B.Node): boolean {
		return this.types.isObject(e);
	}

	/** The type of what a `refTo`, `refItem` or `refProp` refers to. */
	placeOf(e: B.Node): VbaType | null {
		return this.types.placeOf(e);
	}

	/** Whether a store into `e` calls a Property Let or a Property Set of a class of the program. */
	setterOf(e: B.Node): 'let' | 'set' | undefined {
		return this.types.setterOf(e);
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
