// Parameters on the way back: a `Ref<T>` parameter is ByRef, any other ByVal (arrays and user
// types, which VBA only passes ByRef, have neither), a default value makes it Optional, a rest
// parameter is a ParamArray. Substitutes: a default VBA cannot hold as a constant (`b = a * 2`,
// `o = new C()`) is an Optional Variant given its value when `IsMissing`; a destructured
// parameter is one argument unpacked at the start of the body; a hand-written array parameter
// is a ByRef Variant (the array literal it gets is a Variant array, and TypeScript callers see
// what the callee does to it); a function parameter is an Object (a function value).
import type * as B from '@babel/types';
import { vbaIdentifier } from './own-names';
import type { ModuleContext, ProcedureContext } from './context';
import { shortType } from './declaration-style';
import { packedRests, passesOn, restAfterOptional } from './packed-rest';
import { checkpoint } from './order/checkpoint';
import { isPlain, isStructured } from './shapes';
import type { StatementWriter } from './statements';
import { VARIANT, heldArray, listType, type VbaType } from './types';
import { isString } from './vba-types';
import { isConstant, isDefault } from './variables';

/** The type a TypeScript parameter or return annotation declares. */
export function annotated(
	n: { typeAnnotation?: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null },
	ctx: ModuleContext,
): VbaType {
	const t = n.typeAnnotation;
	if (t?.type !== 'TSTypeAnnotation') return VARIANT;
	const v = ctx.program.typeOf(t.typeAnnotation) ?? VARIANT;
	return ctx.handwritten ? heldArray(v) : v;
}

/** What a callback's parameter without an annotation is given: a Variant that holds an object. */
function contextual(n: B.Node, t: VbaType, ctx: ModuleContext): VbaType {
	if (!ctx.handwritten || !isPlain(t) || (n as B.Identifier).typeAnnotation) return t;
	const given = ctx.program.statics.given(n);
	return isStructured(given) && !given.promise ? ctx.program.inVariant(given) : t;
}

export const arraySuffix = (t: VbaType): string => (t.array ? '()' : '');

/** The translator keeps an omitted Variant distinct from explicitly supplied Empty. */
function missingInitializer(node: B.Node | undefined, ctx: ModuleContext): boolean {
	if (
		node?.type === 'CallExpression' &&
		node.callee.type === 'Identifier' &&
		ctx.helpers.get(node.callee.name) === 'heldObject'
	)
		return missingInitializer(node.arguments[0], ctx);
	if (node?.type === 'Identifier') return ctx.helpers.get(node.name) === 'Missing';
	return (
		node?.type === 'CallExpression' &&
		node.callee.type === 'Identifier' &&
		ctx.helpers.get(node.callee.name) === 'ref' &&
		node.arguments.length === 1 &&
		node.arguments[0]?.type === 'Identifier' &&
		ctx.helpers.get(node.arguments[0].name) === 'Missing'
	);
}

/**
 * Whether an argument was left out. To Excel an empty array is missing too: `IsMissing(Array())`.
 * TypeName, unlike IsArray, does not ask an object for its default member.
 */
function isMissing(name: string, t: VbaType): string {
	const known = t.name !== 'Variant' || t.dict || t.object || t.callable || t.big;
	return `IsMissing(${name})${known && !t.list ? '' : ` And TypeName(${name}) = "Error"`}`;
}

/** Events of a UserForm that declare every parameter ByRef, which their handlers must match. */
const BYREF_EVENTS = /^UserForm_(QueryClose|Zoom)$/i;

/**
 * `let_P(k, ...items) { let v: Variant = items.pop(); ... }`: the translator's Property Let with a
 * ParamArray, whose value is a parameter again.
 */
export function restoreValueParameter(
	node: { params: B.Node[]; body: B.Node },
	ctx: ModuleContext,
): void {
	const rest = node.params.at(-1);
	if (ctx.handwritten || rest?.type !== 'RestElement' || node.body.type !== 'BlockStatement')
		return;
	const at = node.body.body.findIndex((s) => s.type !== 'EmptyStatement');
	const first = node.body.body[at];
	const d = first?.type === 'VariableDeclaration' ? first.declarations[0] : undefined;
	const init = d?.init;
	if (
		d?.id.type !== 'Identifier' ||
		init?.type !== 'CallExpression' ||
		init.callee.type !== 'MemberExpression' ||
		init.callee.property.type !== 'Identifier' ||
		init.callee.property.name !== 'pop' ||
		init.callee.object.type !== 'Identifier' ||
		rest.argument.type !== 'Identifier' ||
		init.callee.object.name !== rest.argument.name
	)
		return;
	node.body.body.splice(at, 1);
	node.params.push(d.id);
}

/** Whether a parameter is an optional one in VBA. */
const isLeftOut = (p: B.Node): boolean => {
	const own = p.type === 'TSParameterProperty' ? p.parameter : p;
	return own.type === 'AssignmentPattern' || (own.type === 'Identifier' && own.optional === true);
};

const lower = (s: string): string => s.toLowerCase();

export class ParameterWriter {
	/** Statements the body starts with (defaults of missing arguments, unpacked parameters). */
	readonly setup: ((st: StatementWriter) => void)[] = [];
	private readonly unwrapped = new Set<string>();

	constructor(
		private readonly ctx: ModuleContext,
		private readonly proc: ProcedureContext,
		private readonly st: StatementWriter,
		private readonly list: readonly B.Node[] = [],
		private readonly body: B.Node | null = null,
		/** A constructor, which the function that stands for `new` calls with what it was given. */
		private readonly passedOn = false,
		/** Whether the function is called through a value, which gives it every argument. */
		private readonly isValue = false,
		/** What the calls name the function. */
		private readonly name = '',
		/** The parameters that another procedure of the property takes ByRef. */
		private readonly refs: ReadonlySet<number> = new Set(),
	) {}

	/** A parameter as VBA. */
	param(p: B.Node): string {
		const text = this.written(p);
		// `(state = initial, action)`: VBA lets only optional ones follow, though each call gives them.
		const follows =
			this.ctx.handwritten && this.list.slice(0, this.list.indexOf(p)).some(isLeftOut);
		return follows && !/^(?:Optional|ParamArray) /.test(text) ? `Optional ${text}` : text;
	}

	private written(p: B.Node): string {
		let optional = false;
		let def = '';
		let node = p;
		// A parameter property: the class writer declares the field; the parameter has its own name.
		const property = node.type === 'TSParameterProperty';
		if (node.type === 'TSParameterProperty') node = node.parameter;
		if (node.type === 'AssignmentPattern') {
			optional = true;
			const right = node.right;
			const left = node.left;
			const t = left.type === 'Identifier' ? annotated(left, this.ctx) : VARIANT;
			const constant = isConstant(right, this.st.x) && !t.object && !t.list;
			if (
				this.ctx.handwritten &&
				left.type === 'Identifier' &&
				(!constant || this.passedOn || this.isValue || this.mayBeUndefined(p))
			) {
				const own = property
					? this.proc.names.fresh(`${vbaIdentifier(left.name)}Value`)
					: vbaIdentifier(left.name);
				return this.missingDefault(left, right, t, own, this.isValue || this.mayBeUndefined(p));
			}
			// A default that is the type's own initial value is VBA's default anyway.
			const missing = missingInitializer(right, this.ctx);
			if (!this.ctx.handwritten && left.type === 'Identifier' && t.name === 'Variant' && !t.ref)
				this.unwrapped.add(left.name);
			if (!missing && !isDefault(right, t, this.st.x)) def = ` = ${this.st.x.text(right)}`;
			node = left;
		}
		if (node.type === 'RestElement') {
			const t = annotated(node, this.ctx);
			const id = node.argument.type === 'Identifier' ? node.argument.name : 'args';
			const type: VbaType = t.list
				? t
				: this.ctx.handwritten && !node.typeAnnotation
					? listType()
					: { ...VARIANT, array: true, rank: 1 };
			const name = vbaIdentifier(this.proc.shadowNames.get(id) ?? id);
			this.proc.declare(id, { vbaName: name, type, ref: false }, node.argument);
			if (this.ctx.handwritten) {
				const optional = restAfterOptional(this.list);
				const packed =
					this.isValue || packedRests(this.ctx.info.source.program?.body ?? [], this.ctx).has(node);
				if (optional && !packed)
					this.ctx.unsupported(
						node,
						'VBA has no ParamArray after an Optional parameter: give the other parameters no default, or take an array',
					);
				else if (packed)
					this.ctx.substitute(
						node,
						this.isValue
							? 'The rest parameter of a function that is a value is one array argument'
							: optional
								? 'VBA has no ParamArray after an Optional parameter: the rest parameter is one array argument, and each call passes its items as an array'
								: 'A call spreads an array into this rest parameter, which VBA cannot do: it is one array argument, and each call passes its items as an array',
					);
				if (packed || optional) return `${optional ? 'Optional ' : ''}ByVal ${name} As Variant`;
				if (this.body && passesOn(node, this.body)) {
					// VBA passes no ParamArray on: the variable is a copy of it.
					const given = this.proc.names.fresh(`${name}Given`);
					this.proc.declare(id, { vbaName: name, type: listType(), ref: false }, node.argument);
					this.setup.push((st) => {
						st.emit(`Dim ${name} As Variant`);
						st.emit(`${name} = ${given}`);
					});
					return `ParamArray ${given}() As Variant`;
				}
			}
			return `ParamArray ${name}() As Variant`;
		}
		if (node.type === 'ObjectPattern' || node.type === 'ArrayPattern') return this.unpacked(node);
		if (node.type !== 'Identifier') {
			this.ctx.unsupported(node, `A ${node.type} parameter has no VBA form: name the parameter`);
			return 'arg';
		}
		let t = annotated(node, this.ctx);
		const plainName = vbaIdentifier(this.proc.shadowNames.get(node.name) ?? node.name);
		// (`total(total)`: a function of VBA has its own name as a variable.)
		// (`[on]` and `[next]` get a name that VBA allows once all is written: see legal-names.ts.)
		const isWord = /^[A-Za-z]\w*$/.test(plainName);
		const given = isWord ? `${plainName}Value` : `${node.name.replace(/\W/g, '') || 'v'}Given`;
		const isTaken =
			this.ctx.handwritten &&
			[this.proc.name, vbaIdentifier(this.proc.name)].some((n) => lower(n) === lower(plainName));
		const name = property || isTaken ? this.proc.names.fresh(given) : plainName;
		if (node.optional) {
			optional = true;
			// `x?: T` is undefined when left out: a Variant that is Empty then, as IsNullish expects.
			if (this.ctx.handwritten && !t.array) {
				const missing = isMissing(name, t);
				t = this.ctx.program.inVariant(t);
				this.setup.push((st) => st.emit(`If ${missing} Then ${name} = Empty`));
			}
		}
		// `(a, n) => ...` where the type of its place says that `n` may be left out.
		else if (
			this.isValue &&
			t.name === 'Variant' &&
			!t.list &&
			this.ctx.program.functions.given.mayBeLeftOut(this.list.indexOf(p))
		)
			this.setup.push((st) => st.emit(`If ${isMissing(name, t)} Then ${name} = Empty`));
		const type = contextual(node, t, this.ctx);
		this.proc.declare(node.name, { vbaName: name, type, ref: t.ref }, node);
		// Arrays and user-defined types are always passed ByRef in VBA.
		const named = t.name.toLowerCase();
		const byRefOnly =
			t.array || (this.ctx.program.records.has(named) && !this.ctx.program.enums.has(named));
		const byRefEvent = this.ctx.isForm && BYREF_EVENTS.test(this.proc.name);
		const isRef = t.ref || t.byRef || t.list || this.refs.has(this.list.indexOf(p));
		const passing = byRefOnly || byRefEvent ? '' : isRef ? 'ByRef ' : 'ByVal ';
		const clause = shortType(this.ctx, name, t) ?? `${arraySuffix(t)} As ${t.name}`;
		return `${optional ? 'Optional ' : ''}${passing}${name}${clause}${def}`;
	}

	/** Whether a call gives a parameter `undefined` that VBA does not see as left out. */
	private mayBeUndefined(p: B.Node): boolean {
		const { given } = this.ctx.program.functions;
		return this.name !== '' && given.mayBeUndefined(this.name, this.list.indexOf(p));
	}

	/** Drop only the translator's leading normalization of a matching parameter. */
	dropOptionalSetup(body: B.Statement[]): B.Statement[] {
		if (this.ctx.handwritten) return body;
		let first = 0;
		for (const stmt of body) {
			if (stmt.type !== 'ExpressionStatement') break;
			const e = stmt.expression;
			if (e.type !== 'AssignmentExpression' || e.operator !== '=' || e.left.type !== 'Identifier')
				break;
			const right = e.right;
			if (
				right.type !== 'CallExpression' ||
				right.callee.type !== 'Identifier' ||
				!['unwrapOptionalValue', 'paramArray'].includes(
					this.ctx.helpers.get(right.callee.name) ?? '',
				) ||
				right.arguments.length !== 1 ||
				right.arguments[0]?.type !== 'Identifier' ||
				right.arguments[0].name !== e.left.name ||
				(this.ctx.helpers.get(right.callee.name) === 'unwrapOptionalValue' &&
					!this.unwrapped.delete(e.left.name))
			)
				break;
			first++;
		}
		return body.slice(first);
	}

	/** `b = a * 2`: `Optional ByVal b As Variant`, and `If IsMissing(b) Then b = a * 2` first. */
	private missingDefault(
		left: B.Identifier,
		right: B.Expression,
		t: VbaType,
		name: string,
		maybeEmpty: boolean,
	): string {
		// `whole = [9]` says what it is as well as a type does.
		// (`d = null` says nothing: a call may give a number.)
		const isOpen = !left.typeAnnotation && right.type === 'NullLiteral';
		const given = left.typeAnnotation || isOpen ? null : this.st.x.kindOf(right);
		if (given?.object || given?.list) t = given;
		const type: VbaType = t.object || t.list ? t : VARIANT;
		this.proc.declare(left.name, { vbaName: name, type, ref: false }, left);
		this.ctx.substitute(
			left,
			this.passedOn
				? 'The parameter is an Optional Variant, given its default when IsMissing: new passes a missing argument on'
				: maybeEmpty
					? 'An argument can be undefined, which VBA gives no default for: the parameter is an Optional Variant, given its default when IsMissing or IsEmpty'
					: 'A default VBA cannot hold as a constant: the parameter is an Optional Variant, given its default when IsMissing',
		);
		this.setup.push((st) => {
			// Without a type, the parameter has that of its default.
			const known = left.typeAnnotation || t.list || isOpen ? t : (st.x.kindOf(right) ?? t);
			const missing = isMissing(name, known);
			const test = maybeEmpty ? `${missing} Or IsEmpty(${name})` : missing;
			const back = checkpoint(st.x);
			const value = st.x.text(right);
			if (st.proc.prelude.length === 0) {
				st.emit(`If ${test} Then ${st.x.store(name, right, value, t.object ? t : null)}`);
				return;
			}
			// What the default needs first runs only for the default.
			back();
			st.emit(`If ${test} Then`);
			st.nested(() => {
				const text = st.x.text(right);
				st.emit(st.x.store(name, right, text, t.object ? t : null));
			});
			st.w.line('End If');
		});
		return `Optional ByVal ${name} As Variant`;
	}

	/** `{ a, b }: Point`: one parameter, unpacked into locals at the start of the body. */
	private unpacked(node: B.ObjectPattern | B.ArrayPattern): string {
		const name = this.proc.temp('arg');
		const t = contextual(node, annotated(node, this.ctx), this.ctx);
		this.proc.declare(name, { vbaName: name, type: t, ref: false });
		this.ctx.substitute(
			node,
			'A destructured parameter is one argument whose parts are copied to locals at the start',
		);
		// `([first, ...rest]) =>` of a callback that gets texts.
		const given = this.ctx.handwritten ? this.ctx.program.statics.given(node) : null;
		const from = isPlain(t) && isString(given) ? given : t;
		this.setup.push((st) => st.x.sub.destructure.unpack(node, name, from));
		const named = t.name.toLowerCase();
		const byRefOnly = this.ctx.program.records.has(named) && !this.ctx.program.enums.has(named);
		return `${byRefOnly ? '' : 'ByVal '}${name} As ${t.name}`;
	}
}
