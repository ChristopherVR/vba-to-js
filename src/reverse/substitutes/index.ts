// The substitutes: TypeScript VBA has no direct form for, written as VBA that does the same job.
// Each family is a small class; `Substitutes` routes a node to the one that knows it, and the
// writers ask it before falling back to their own forms. Each substitute reports a `substitute`
// warning at its TypeScript span saying how its VBA behaves differently, if at all; what has no
// meaningful VBA form is a `subset` error saying why and what to write instead (refusals.ts).
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { HeldCollections } from './held-collections';
import { className } from './constructor-of';
import { atom, PREC, type Out } from '../syntax';
import { VARIANT, type VbaType } from '../types';
import { BigInts } from './bigint';
import { Bits } from './bits';
import { CallbackWriter } from './callbacks';
import { CollectionWriter } from './collections';
import { isFunction } from '../desugar/rewrite';
import { ConditionalWriter } from './conditional';
import { DestructureWriter } from './destructure';
import { HeldArrays } from './held-arrays';
import { LentArrays } from './lent-arrays';
import { IterationWriter } from './iteration';
import { LambdaWriter } from './lambdas';
import { LibraryWriter } from './library';
import { ModuleConstants } from './constants';
import { RegularExpressions } from './regexp';
import { refuseExpression, refusedGlobal, refuseStatement } from './refusals';
import { Dates } from './dates';
import { LocaleTexts } from './locale';
import { Responses } from './responses';
import { SpreadWriter } from './spread';
import { SupportCalls } from './support-calls';
import { ErrorSubstitutes } from './try';
import { TypeTests } from './type-tests';
import { OwnOrLibrary } from './own-or-library';
import { UnknownMembers } from './unknown-members';

/** `text.replace(pattern, (all) => ...)`. */
const isReplacing = ({ callee: c, arguments: [, f] }: B.CallExpression): boolean =>
	c.type === 'MemberExpression' &&
	!c.computed &&
	c.property.type === 'Identifier' &&
	/^replace(?:All)?$/.test(c.property.name) &&
	!!f &&
	isFunction(f);

export class Substitutes {
	readonly conditional: ConditionalWriter;
	readonly collections: CollectionWriter;
	readonly library: LibraryWriter;
	readonly callbacks: CallbackWriter;
	readonly lambdas: LambdaWriter;
	readonly iteration: IterationWriter;
	readonly errors: ErrorSubstitutes;
	readonly inside: HeldCollections;
	readonly destructure: DestructureWriter;
	readonly spread: SpreadWriter;
	readonly types: TypeTests;
	readonly constants: ModuleConstants;
	readonly regexps: RegularExpressions;
	readonly bigints: BigInts;
	readonly bits: Bits;
	readonly support: SupportCalls;
	readonly responses: Responses;
	readonly dates: Dates;
	readonly locale: LocaleTexts;
	readonly held: HeldArrays;
	readonly lent: LentArrays;
	readonly unknown: UnknownMembers;
	readonly own: OwnOrLibrary;

	constructor(private readonly x: ExpressionWriter) {
		this.conditional = new ConditionalWriter(x);
		this.collections = new CollectionWriter(x);
		this.library = new LibraryWriter(x);
		this.callbacks = new CallbackWriter(x);
		this.lambdas = new LambdaWriter(x);
		this.iteration = new IterationWriter(x);
		this.errors = new ErrorSubstitutes(x);
		this.inside = new HeldCollections(x);
		this.destructure = new DestructureWriter(x);
		this.spread = new SpreadWriter(x);
		this.types = new TypeTests(x);
		this.constants = new ModuleConstants(x);
		this.regexps = new RegularExpressions(x);
		this.bigints = new BigInts(x);
		this.bits = new Bits(x);
		this.support = new SupportCalls(x);
		this.responses = new Responses(x);
		this.dates = new Dates(x);
		this.locale = new LocaleTexts(x);
		this.held = new HeldArrays(x);
		this.lent = new LentArrays(x);
		this.unknown = new UnknownMembers(x);
		this.own = new OwnOrLibrary(x);
	}

	private get ctx() {
		return this.x.ctx;
	}

	/** An expression the ordinary writer has no case for. */
	expression(e: B.Node): Out {
		switch (e.type) {
			case 'ConditionalExpression':
				return this.conditional.ternary(e);
			case 'OptionalMemberExpression':
			case 'OptionalCallExpression':
				return this.conditional.optional(e);
			case 'ArrowFunctionExpression':
			case 'FunctionExpression':
				return this.lambdas.value(e);
			case 'RegExpLiteral':
				return this.regexps.create(e);
			case 'BigIntLiteral':
				return this.bigints.literal(e);
			case 'ObjectExpression':
				return this.collections.object(e);
			case 'AwaitExpression':
				this.ctx.substitute(
					e,
					'await is written as the value itself: VBA runs the call synchronously',
				);
				return this.x.write(e.argument);
			case 'SequenceExpression': {
				const last = e.expressions.at(-1) as B.Expression;
				for (const p of e.expressions.slice(0, -1))
					this.x.before(() => {
						for (const line of this.effect(p, p)) this.x.st.emit(line);
					});
				return this.x.write(last);
			}
			case 'AssignmentExpression': {
				// `a = b = 0`: the assignment first, then its target as the value.
				this.ctx.substitute(
					e,
					'An assignment used as a value is written as a statement before this one',
				);
				const stored = this.x.order.targets.store(e, true);
				this.x.before(() => {
					for (const line of this.x.st.simple.assignment(stored).split('\n')) this.x.st.emit(line);
				});
				return this.x.write(
					this.x.order.targets.hasSetter(stored.left) ? stored.right : stored.left,
				);
			}
			case 'UpdateExpression':
				return this.update(e);
			default:
				return refuseExpression(this.x, e);
		}
	}

	/** `i++` as a value: the old value in a temporary (`++i`: the new value), then the update. */
	private update(e: B.UpdateExpression): Out {
		this.ctx.substitute(
			e,
			'An increment used as a value is written as a statement before this one',
		);
		if (e.prefix && this.x.order.targets.hasSetter(e.argument)) {
			const right = { type: 'NumericLiteral', value: 1, loc: e.loc };
			const operator = e.operator === '++' ? '+=' : '-=';
			return this.x.write({
				...e,
				type: 'AssignmentExpression',
				operator,
				left: e.argument,
				right,
			} as B.Node);
		}
		e = this.x.order.targets.store(e, true);
		const step = (): void =>
			this.x.before(() => {
				for (const line of this.step(e)) this.x.st.emit(line);
			});
		if (e.prefix) {
			step();
			return atom(this.x.text(e.argument));
		}
		const t = this.x.temp('old', this.x.kindOf(e.argument));
		this.x.before(() => this.x.st.emit(`${t} = ${this.x.text(e.argument)}`));
		step();
		return atom(t);
	}

	/** `i++` as a statement. */
	step(at: B.UpdateExpression): string[] {
		const e = this.x.order.targets.store(at);
		const { json } = this.collections;
		const own = json.isItem(e.argument) ? null : this.bigints.step(e);
		if (own) return [own];
		const held = this.held.update(e);
		if (held) return this.x.st.simple.assignment(held).split('\n');
		const part = json.update(e);
		if (part !== null) return part ? part.split('\n') : [];
		const target = this.x.text(e.argument);
		return [`${target} = ${target} ${e.operator === '++' ? '+' : '-'} 1`];
	}

	/** A member with a substitute (`xs.length`, `o.key` of a Dictionary, `Math.PI`), or null. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const refused = refusedGlobal(this.x, e);
		if (refused) return this.x.unsupported(e, refused);
		return (
			className(this.x, e) ??
			this.constants.member(e) ??
			this.errors.member(e) ??
			this.support.member(e) ??
			this.responses.member(e) ??
			this.collections.member(e) ??
			this.regexps.member(e) ??
			this.library.member(e) ??
			this.unknown.read(e)
		);
	}

	/** A unary operator VBA lacks (`typeof`, `delete`). */
	unary(e: B.UnaryExpression): Out {
		if (e.operator === 'typeof') return this.types.typeOf(e.argument);
		if (e.operator === 'delete') return this.collections.deleteValue(e);
		return this.x.unsupported(e, `The ${e.operator} operator has no VBA form`);
	}

	/** A binary or logical operator written another way, or null for the ordinary form. */
	binary(e: B.BinaryExpression | B.LogicalExpression): Out | null {
		if (e.type === 'LogicalExpression') {
			// The translator's read of a place that can hold the null string.
			if (
				e.operator === '??' &&
				!this.x.ctx.handwritten &&
				e.right.type === 'StringLiteral' &&
				e.right.value === ''
			)
				return this.x.write(e.left);
			if (e.operator === '??')
				return this.library.strings.orNoText(e) ?? this.conditional.coalesce(e);
			return this.conditional.shortCircuit(e);
		}
		if (e.operator === 'in') return this.collections.has(e);
		return (
			this.dates.binary(e) ??
			this.types.binary(e) ??
			this.bigints.binary(e) ??
			this.regexps.binary(e)
		);
	}

	/** A binary operator with no VBA spelling (shifts, `>>>`). */
	operator(e: B.BinaryExpression | B.LogicalExpression, l: Out, r: Out): Out {
		return this.library.shift(e, l, r);
	}

	/** A call with a substitute, or null. */
	call(e: B.CallExpression): Out | null {
		const refused = refusedGlobal(this.x, e);
		if (refused) return this.x.unsupported(e, refused);
		if (this.isOfModule(e.callee)) return null;
		return (
			this.own.call(e, true) ??
			this.support.call(e) ??
			this.responses.call(e) ??
			this.locale.call(e) ??
			this.dates.call(e) ??
			this.lambdas.call(e) ??
			this.regexps.call(e) ??
			this.bigints.call(e) ??
			this.callbacks.call(e) ??
			this.collections.call(e) ??
			this.library.call(e) ??
			this.unknown.call(e)?.value ??
			null
		);
	}

	/** `lib.join(a)` of a module imported whole: its own function, not a method of an array. */
	private isOfModule(callee: B.Node): boolean {
		if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier') return false;
		const { name } = callee.object;
		return (
			this.ctx.handwritten &&
			this.ctx.namespaces.has(name) &&
			!this.x.proc.lookup(name) &&
			callee.property.type === 'Identifier' &&
			this.x.functions.named(callee.property.name).some((f) => f.type === 'FunctionDeclaration')
		);
	}

	/** A call written as a statement with a substitute's statement form, or null. */
	callStatement(e: B.CallExpression): string[] | null {
		const refused = refusedGlobal(this.x, e);
		if (refused) return this.discard(this.x.unsupported(e, refused));
		if (this.isOfModule(e.callee)) return null;
		if (this.own.call(e, false)) return [];
		const lines =
			this.support.callStatement(e) ??
			this.lambdas.callStatement(e) ??
			this.regexps.callStatement(e) ??
			this.callbacks.callStatement(e) ??
			this.collections.callStatement(e) ??
			this.library.callStatement(e);
		if (lines) return lines;
		// (`source.replace(pattern, (all, name) => { found.push(name); ... })` for what the function does.)
		const unknown = isReplacing(e) ? null : this.unknown.call(e);
		if (unknown) return [unknown.statement];
		const out = this.call(e);
		return out ? this.discard(out) : null;
	}

	/** An expression statement other than an assignment or call. */
	expressionStatement(e: B.Expression, s: B.Node): string[] {
		return this.effect(e, s);
	}

	/** Writes an expression for what it does, dropping its value. */
	private effect(e: B.Expression, s: B.Node): string[] {
		switch (e.type) {
			case 'LogicalExpression':
			case 'ConditionalExpression':
				return this.conditional.statement(e);
			case 'OptionalCallExpression':
			case 'OptionalMemberExpression':
				return this.conditional.optionalStatement(e);
			case 'AwaitExpression':
				this.ctx.substitute(e, 'await is written as the call itself: VBA runs it synchronously');
				return this.effect(e.argument, s);
			case 'SequenceExpression':
				// Each part is written before the next, which may need lines of its own.
				for (const p of e.expressions.slice(0, -1))
					this.x.before(() => {
						for (const line of this.effect(p, p)) this.x.st.emit(line);
					});
				return this.effect(e.expressions.at(-1) as B.Expression, s);
			case 'AssignmentExpression':
				return this.x.st.simple.assignment(e).split('\n');
			case 'CallExpression':
				return this.x.order.run(
					e,
					(n) =>
						this.lent.statement(n) ??
						this.callStatement(n) ?? [
							this.x.text(n).replace(/^(?:[A-Za-z_]|\[\w+\])[\w.[\]]*\(/, 'Call $&'),
						],
				);
			case 'UpdateExpression':
				return this.step(e);
			case 'UnaryExpression':
				if (e.operator === 'delete') return this.collections.deleteStatement(e);
				if (e.operator === 'void') return this.effect(e.argument, s);
				break;
			default:
				break;
		}
		const out = this.x.write(e);
		// `new Task();` makes an object only for what its constructor does.
		if (e.type === 'NewExpression' && /^New \w+$/.test(out.text) && this.ctx.handwritten)
			return [`With ${out.text}`, 'End With'];
		// `f() + g()` for what the calls do: VBA evaluates it only to store it.
		// A place is only read, and `Call xs(0)` is no VBA.
		if ((out.prec < PREC.atom || e.type === 'MemberExpression') && this.ctx.handwritten) {
			if (!this.x.order.changesAnything(e)) return [];
			const t = this.x.temp('unused', VARIANT);
			return [`${t} = ${out.text}`];
		}
		return this.discard(out);
	}

	/** A value computed for its effects: a call kept with `Call`, anything else dropped. */
	private discard(out: Out): string[] {
		if (/^[A-Za-z_][\w.]*$/.test(out.text) || out.text.startsWith('[')) return [];
		if (/^[A-Za-z_][\w.$]*\(.*\)$/s.test(out.text)) return [`Call ${out.text}`];
		return [];
	}

	/** An assignment with a substitute form (`a ??= b`, `xs.length = 0`), or null. */
	assignment(e: B.AssignmentExpression): string | null {
		return (
			this.conditional.assignment(e) ?? this.held.assignment(e) ?? this.collections.assignment(e)
		);
	}

	/** A statement the ordinary writer has no case for. */
	statement(s: B.Statement): void {
		if (s.type === 'FunctionDeclaration') return this.lambdas.localFunction(s);
		refuseStatement(this.x, s);
	}

	/** The type a substituted call gives, when known. */
	resultType(e: B.CallExpression | B.OptionalCallExpression): VbaType | null {
		if (e.type === 'OptionalCallExpression') return null;
		return (
			this.support.resultType(e) ??
			this.responses.type(e) ??
			this.locale.resultType(e) ??
			this.dates.type(e) ??
			this.lambdas.resultType(e) ??
			this.regexps.resultType(e) ??
			this.bigints.resultType(e) ??
			this.collections.json.resultType(e) ??
			this.callbacks.resultType(e) ??
			this.collections.resultType(e) ??
			this.library.resultType(e)
		);
	}

	/** The type of a member that is a constant (a `const` object's property, a string enum's). */
	constantType(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		return this.constants.constantType(e);
	}
}
