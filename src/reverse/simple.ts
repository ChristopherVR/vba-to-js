// Simple statements on the way back: assignments (`Let`, `Set`, the string statements `Mid`,
// `LSet` and `RSet`, `ReDim` of a Variant), calls (with VBA's statement form `Foo a, b`), the
// statement helpers (`Debug.Print`, `ReDim`, `Erase`, `RaiseEvent`, property setters) and
// `return` (`Exit Sub`, or `F = x` in a Function).
import type * as B from '@babel/types';
import type { Made } from './desugar/rewrite';
import { bare } from './substitutes/bare';
import { vbaMember } from '../bridge/names';
import { vbaIdentifier } from './own-names';
import { basicStore, unknownStore, variantStore } from './basic';
import { fileText } from './files';
import { propertyStore, variantInvocation } from './function-shape';
import { returnedValue } from './procedure-spec';
import type { StatementWriter } from './statements';
import { atom, PREC, wrap } from './syntax';
import { VARIANT } from './types';
import { boundsText, isDefault } from './variables';

/** Assignment-like helpers whose result is stored back into their first argument. */
const STRING_STATEMENTS = new Set(['MidSet', 'MidBSet', 'LSet', 'RSet']);

export class SimpleWriter {
	constructor(private readonly st: StatementWriter) {}

	private get x() {
		return this.st.x;
	}

	private get ctx() {
		return this.st.ctx;
	}

	expression(s: B.ExpressionStatement): void {
		const e = s.expression;
		const text = this.text(e, s);
		if (text !== null) this.st.line(s, ...text);
		else this.st.line(s);
	}

	/** The lines of a call as a statement. */
	lines(e: B.CallExpression): string[] {
		return this.text(e, e) ?? [];
	}

	/** The VBA lines of an expression statement; null writes nothing (the trailing pragma, if any). */
	private text(e: B.Expression, s: B.Node): string[] | null {
		switch (e.type) {
			case 'AssignmentExpression':
				return this.assignment(e).split('\n');
			case 'UpdateExpression':
				return this.x.sub.step(e);
			case 'CallExpression':
				return this.x.order.run(e, (n) => {
					const call = this.x.sub.inside.call(n);
					const { sub } = this.x;
					return sub.lent.statement(call) ?? sub.callStatement(call) ?? this.call(call);
				});
			default:
				return this.x.sub.expressionStatement(e, s);
		}
	}

	/** An assignment as a VBA statement (`x = 1`, `Set o = New C`, `o("key") = v`). */
	assignment(at: B.AssignmentExpression): string {
		const e = this.x.order.targets.store({
			...at,
			left: this.x.types.named(bare(at.left) as B.LVal),
		});
		const target = e.left;
		if (target.type !== 'Identifier' && target.type !== 'MemberExpression') {
			const lines = this.x.sub.destructure.assignment(e);
			return lines.join('\n');
		}
		const substituted = this.x.sub.assignment(e);
		if (substituted !== null) return substituted;
		const value = this.unchecked(e.right);
		if (e.operator === '=' && this.isGrowing(target)) return this.put(target, value);
		const lhs = this.x.text(target);
		if (e.operator !== '=') {
			const op = e.operator.slice(0, -1);
			const fake = {
				type: 'BinaryExpression',
				operator: op,
				left: target,
				right: value,
				loc: e.loc,
			} as B.BinaryExpression;
			return `${lhs} = ${this.x.text(fake)}`;
		}
		if (value.type === 'CallExpression') {
			const helper = this.x.calls.helperName(value.callee);
			const args = value.arguments as B.Expression[];
			if (helper && STRING_STATEMENTS.has(helper)) {
				const v = args.at(-1) as B.Expression;
				if (helper === 'LSet' || helper === 'RSet') return `${helper} ${lhs} = ${this.x.text(v)}`;
				const name = helper === 'MidBSet' ? 'MidB' : 'Mid';
				return `${name}(${lhs}, ${this.x.calls.args(args.slice(1, -1))}) = ${this.x.text(v)}`;
			}
			if (helper === 'hookEvents') return `Set ${lhs} = ${this.x.text(args[2] as B.Expression)}`;
			if (helper === 'ReDimPreserveVariant') {
				const type = args[1]?.type === 'StringLiteral' ? args[1].value : null;
				const bounds = boundsText(this.x, args.slice(type === null ? 1 : 2));
				return `ReDim Preserve ${lhs}(${bounds})${type === null ? '' : ` As ${type}`}`;
			}
			if (helper === 'redimmed' || helper === 'redimmedLike' || helper === 'newArray') {
				const element = args[0]?.type === 'StringLiteral' ? args[0].value : 'Variant';
				const as = helper === 'redimmed' && element !== 'Variant' ? ` As ${element}` : '';
				return `ReDim ${lhs}(${boundsText(this.x, args.slice(1))})${as}`;
			}
		}
		if (this.isSetReference(value) && this.x.setterOf(target) !== 'let')
			return `Set ${lhs} = ${this.x.text(value)}`;
		const basic = basicStore(this.x, lhs, value);
		if (basic) return basic;
		if (this.ctx.handwritten) {
			const t = this.x.kindOf(target);
			return this.x.store(lhs, value, this.x.text(value), t && t.name !== 'Variant' ? t : null);
		}
		const setter = this.x.setterOf(target);
		const set = setter
			? setter === 'set'
			: this.x.isObject(target) || this.x.isObject(value) || this.isHostObject(target, value);
		return `${set ? 'Set ' : ''}${lhs} = ${this.x.text(value)}`;
	}

	/** Whether a store may be past the end of its array (loose-items.ts). */
	isGrowing(e: B.Node): e is B.MemberExpression {
		if (e.type !== 'MemberExpression' || !(e as Made).grows) return false;
		return !this.x.kindOf(e.object)?.dict;
	}

	/** `xs[i] = value` of an item the array may not have yet. */
	put(target: B.MemberExpression, value: B.Expression): string {
		const open = this.x.sub.unknown.put(target, value);
		if (open) return open;
		const parts = [target.object, target.property as B.Expression, value].map((p) =>
			this.x.text(p),
		);
		return `${this.ctx.generated.support.call('ArrayPut')} ${parts.join(', ')}`;
	}

	/** `unlocked(v, value)` checks what VBA checks itself while a For Each walks the array in `v`. */
	private unchecked(value: B.Expression): B.Expression {
		if (value.type !== 'CallExpression') return value;
		const held = this.x.calls.helperName(value.callee) === 'unlocked';
		return held ? ((value.arguments[1] as B.Expression | undefined) ?? value) : value;
	}

	/**
	 * `v = host.Selection` into a Variant of the program: a `Set`. (What a plain store reads of the
	 * host goes through `asVariant`, and its constants have names in lower case: `xlUp`.)
	 */
	private isHostObject(target: B.LVal | null, value: B.Expression): boolean {
		if (this.ctx.handwritten || value.type !== 'MemberExpression' || value.computed) return false;
		const { object, property } = value;
		if (object.type !== 'Identifier' || !this.ctx.hosts.has(object.name)) return false;
		if (property.type !== 'Identifier' || !/^[A-Z]/.test(property.name)) return false;
		if (target?.type !== 'MemberExpression' || target.computed) return true;
		// (A property of a host object may take the value of another one.)
		const of = bare(target.object);
		if (of.type === 'ThisExpression') return true;
		const t = this.x.kindOf(of);
		return !!t && (!t.object || this.ctx.program.classes.has(t.name.toLowerCase()));
	}

	private isSetReference(value: B.Expression): boolean {
		if (value.type !== 'CallExpression') return false;
		const helper = this.x.calls.helperName(value.callee);
		// What a record or a host object is given is marked as escaping.
		const inner = value.arguments[0];
		if (helper === 'escapeReference' && inner) return this.isSetReference(inner as B.Expression);
		return helper === 'setReference';
	}

	private call(e: B.CallExpression): string[] | null {
		const callee = e.callee;
		const args = e.arguments as B.Expression[];
		const helper = this.x.calls.helperName(callee);
		switch (helper) {
			case 'withArrayRefs':
			case 'variantCall': {
				const invoke = variantInvocation(e);
				if (invoke) return this.text(invoke, e);
				break;
			}
			case 'ReDim':
			case 'ReDimPreserve':
			case 'ReDimPreserveVariant':
				return [
					`ReDim ${helper === 'ReDim' ? '' : 'Preserve '}${this.x.text(args[0] as B.Expression)}(${boundsText(this.x, args.slice(1))})`,
				];
			case 'Erase':
				return [`Erase ${this.x.calls.args(args)}`];
			case 'LSetRef':
			case 'RSetRef':
				return args[0] && args[1]
					? [`${helper.slice(0, 4)} ${this.x.text(args[0])} = ${this.x.text(args[1])}`]
					: null;
			case 'MidSetRef':
			case 'MidBSetRef': {
				const [target, start, length, value] = args;
				if (!target || !start || !length || !value) return null;
				const name = helper === 'MidBSetRef' ? 'MidB' : 'Mid';
				const positions =
					length.type === 'Identifier' && length.name === 'undefined' ? [start] : [start, length];
				return [
					`${name}(${this.x.text(target)}, ${this.x.calls.args(positions)}) = ${this.x.text(value)}`,
				];
			}
			case 'notTranslated':
				return [args[0]?.type === 'StringLiteral' ? args[0].value : "' (not translated)"];
			case 'vbCall':
			case 'vbInvoke':
				return [this.statementCall(this.x.calls.lateMember(e), args.slice(2), callee)];
			case 'vbSetMember': {
				const prefix = args[3]?.type === 'StringLiteral' && args[3].value === 'set' ? 'Set ' : '';
				return [`${prefix}${this.x.calls.lateMember(e)} = ${this.x.text(args[2] as B.Expression)}`];
			}
			case 'vbStoreIndex': {
				const [target, member, access, ...indices] = args;
				const value = indices.pop();
				// `letItem` and `setVariant` say how the target is declared, too.
				const marked = access?.type === 'StringLiteral' ? access.value : '';
				const how = marked.replace(/(Item|Variant|Key)$/, '');
				if (
					!target ||
					!value ||
					!indices.length ||
					!how ||
					!['let', 'set', 'basic', 'object'].includes(how)
				)
					return [
						this.x.unsupported(
							e,
							'vbStoreIndex needs a receiver, member, access, indices and value',
						).text,
					];
				const lhs =
					member?.type === 'StringLiteral' && member.value === ''
						? wrap(this.x.write(target), PREC.atom)
						: this.x.calls.lateMember(e);
				const key =
					member?.type === 'StringLiteral' && member.value === ''
						? this.x.calls.withKey(target, indices, marked.endsWith('Key') ? lhs : null)
						: null;
				// (`Items()("v") = 3`: `Items("v")` may hand "v" to a parameter.)
				const isDirect = member?.type === 'StringLiteral' && member.value === '';
				const gap = isDirect ? this.x.gap(target, lhs) : '';
				const place = key ?? `${lhs}${gap}(${this.x.calls.args(indices)})`;
				if (how === 'basic' && !this.ctx.basic) return [variantStore(this.x, place, value, lhs)];
				const prefix =
					how === 'set' ? 'Set ' : this.ctx.basic && /^(let|object)$/.test(how) ? 'Let ' : '';
				return [`${prefix}${place} = ${this.x.text(value)}`];
			}
			case 'LSetRecord':
				if (![2, 4].includes(args.length) || !args[0] || !args[1]) return null;
				return [`LSet ${this.x.text(args[0])} = ${this.x.text(args[1])}`];
			case 'SetDate':
			case 'SetTime':
			case 'SetCalendar':
				return args[0] ? [`${helper.slice(3)} = ${this.x.text(args[0])}`] : null;
			case 'vbStoreProperty': {
				const setter = propertyStore(e);
				if (setter?.type === 'AssignmentExpression') return this.assignment(setter).split('\n');
				if (setter) return this.call(setter);
				return [this.x.unsupported(e, 'Expected a property setter callback').text];
			}
			case 'vbStoreArray': {
				const [value, target, ...indices] = args;
				if (!value || !target || !indices.length) return null;
				const place = `${wrap(this.x.write(target), PREC.atom)}(${this.x.calls.args(indices)})`;
				return [
					basicStore(this.x, place, value) ?? `${place} = ${this.x.text(this.unchecked(value))}`,
				];
			}
			case 'vbLetDefault':
				return [
					`${this.ctx.basic ? 'Let ' : ''}${this.x.text(args[0] as B.Expression)} = ${this.x.text(args[1] as B.Expression)}`,
				];
			case null:
				break;
			default:
				return [this.statementCall(this.x.text(callee as B.Expression), args)];
		}
		if (callee.type === 'Identifier') {
			if (this.st.proc.subroutines.has(callee.name)) return [`GoSub ${vbaIdentifier(callee.name)}`];
			const setter = /^(let|set)_(.+)$/.exec(callee.name);
			if (setter && args.length >= 1) {
				const from = this.ctx.imported.get(callee.name);
				const name = from ? this.x.name(setter[2] as string) : (setter[2] as string);
				const qualified =
					from && !this.ctx.imported.has(setter[2] as string)
						? this.qualify(from.module, setter[2] as string)
						: name;
				const index = this.x.calls.args(args.slice(0, -1));
				const value = this.unchecked(args.at(-1) as B.Expression);
				const place = `${qualified}${index ? `(${index})` : ''}`;
				const basic = basicStore(this.x, place, value);
				if (basic) return [basic];
				// A variable's setter stores what an assignment in its own module would.
				const variable =
					from &&
					this.ctx.program.modules
						.get(from.module.toLowerCase())
						?.variables.get((setter[2] as string).toLowerCase());
				const set =
					setter[1] === 'set' ||
					this.isSetReference(value) ||
					(variable !== undefined &&
						!this.ctx.basic &&
						((variable?.object && !variable.array) || this.x.isObject(value)));
				return [`${set ? 'Set ' : ''}${place} = ${this.x.text(value)}`];
			}
		}
		if (
			callee.type === 'MemberExpression' &&
			!callee.computed &&
			callee.property.type === 'Identifier'
		) {
			const prop = callee.property.name;
			const o = callee.object;
			if (o.type === 'Identifier' && this.x.calls.helperName(o) === 'VbaFiles')
				return [fileText(this.x, e, prop, args, (items) => this.print(items))];
			// `Debug.Print(a, Debug.Zone, b, Debug.Keep)`: `Debug.Print a, b;`.
			if (o.type === 'Identifier' && this.x.calls.helperName(o) === 'Debug' && prop === 'Print')
				return [this.print(args)];
			if (o.type === 'Identifier' && this.x.calls.helperName(o) === 'Err' && prop === 'capture')
				return null;
			if (
				o.type === 'Identifier' &&
				this.x.calls.helperName(o) === 'Err' &&
				prop === 'raiseStatement' &&
				args.length === 1
			)
				return [`Error ${this.x.calls.args(args)}`];
			// `this.Changed.raise(x)`: `RaiseEvent Changed(x)`.
			if (
				prop === 'raise' &&
				o.type === 'MemberExpression' &&
				o.object.type === 'ThisExpression' &&
				o.property.type === 'Identifier'
			) {
				const list = this.x.calls.args(args);
				return [`RaiseEvent ${vbaIdentifier(o.property.name)}${list ? `(${list})` : ''}`];
			}
			const setter = /^(let|set)_(.+)$/.exec(prop);
			if (setter && args.length >= 1) {
				const owner = this.x.calls.qualifier(o);
				const index = this.x.calls.args(args.slice(0, -1));
				const member = this.ctx.interfaceMember(setter[2] as string, owner === '');
				const property = owner === '' ? vbaIdentifier(member) : vbaMember(member);
				const target = `${owner}${property}${index ? `(${index})` : ''}`;
				return [
					`${setter[1] === 'set' || this.isSetReference(args.at(-1) as B.Expression) ? 'Set ' : ''}${target} = ${this.x.text(args.at(-1) as B.Expression)}`,
				];
			}
		}
		const target = wrap(this.x.write(callee as B.Expression), PREC.atom);
		return [this.statementCall(target, args, callee)];
	}

	/** A module variable of another module: `ModB.Counter` when this module has the name too. */
	private qualify(module: string, name: string): string {
		const clash =
			this.ctx.globals.has(name.toLowerCase()) || this.ctx.info.functions.has(name.toLowerCase());
		return clash || this.ctx.isDocumentModule(module)
			? `${module}.${vbaMember(name)}`
			: vbaIdentifier(name);
	}

	/** `Foo a, b`: a call as a statement, without parentheses. */
	private statementCall(target: string, args: readonly B.Node[], callee?: B.Node): string {
		const list = this.x.calls.args(args, callee);
		return list ? `${target} ${list}` : target;
	}

	/** `Debug.Print` items: `Debug.Zone` is `,`, `Debug.Keep` a final `;`, others `;`. */
	private print(args: readonly B.Expression[]): string {
		let text = '';
		let pending = '';
		for (const a of args) {
			if (
				a.type === 'MemberExpression' &&
				a.object.type === 'Identifier' &&
				this.x.calls.helperName(a.object) === 'Debug' &&
				a.property.type === 'Identifier'
			) {
				pending = a.property.name === 'Zone' ? ',' : ';';
				text += pending;
				continue;
			}
			if (text !== '' && pending === '') text += ';';
			text += `${text === '' ? '' : ' '}${this.x.text(a)}`;
			pending = '';
		}
		return text === '' ? 'Debug.Print' : `Debug.Print ${text}`;
	}

	/** `return`: `Exit Sub`, or `F = x` and `Exit Function` (not where the procedure ends). */
	returnStatement(s: B.ReturnStatement, tail: boolean): void {
		const proc = this.st.proc;
		const frame = proc.exits.at(-1);
		if (frame) {
			frame.writeReturn(s, s.argument ?? null);
			return;
		}
		const exit = `Exit ${proc.exitKeyword}`;
		const arg = returnedValue(s, this.ctx);
		const atEnd = tail && this.st.atTopLevelEnd;
		// `return 0` where a Function ends: the result's initial value, which VBA returns anyway.
		if (arg && atEnd && proc.returnsValue && isDefault(arg, proc.resultType ?? VARIANT, this.x)) {
			this.st.line(s);
			return;
		}
		if (!arg || (arg.type === 'Identifier' && arg.name === proc.resultVar)) {
			if (!(tail && this.st.atTopLevelEnd)) this.st.line(s, exit);
			else this.st.line(s);
			return;
		}
		if (!proc.returnsValue && this.ctx.handwritten) {
			// `on((e) => seen.push(e))`: a function for what it does may give a value nobody takes.
			this.st.line(s, ...(this.text(arg, s) ?? []), ...(atEnd ? [] : [exit]));
			return;
		}
		if (!proc.returnsValue) {
			this.x.unsupported(s, 'A Sub cannot return a value');
			this.st.line(s, exit);
			return;
		}
		const assign = this.resultStore(proc.name, arg);
		if (tail) this.st.line(s, ...assign);
		else this.st.line(s, ...assign, exit);
	}

	/**
	 * `F = value` (or `Set F = value`). A hand-written Variant function returning a value whose
	 * kind is not known tests it, since `F` cannot be handed to a procedure to store into.
	 */
	resultStore(target: string, arg: B.Expression): string[] {
		const basic = basicStore(this.x, target, arg);
		if (basic) return [basic];
		const proc = this.st.proc;
		const t = this.x.kindOf(arg);
		// (A value of type `any` can be an object as well.)
		// (`let at = null; if (x) at = [1, 2]; return at;`: a list, or Nothing.)
		const isOpen = this.ctx.handwritten && !!t?.nullable && proc.resultType?.name === 'Variant';
		const known =
			(!isOpen && !!t && (t.name !== 'Variant' || t.array || !!t.list || !!t.big || !!t.nan)) ||
			(proc.resultType !== null && proc.resultType.name !== 'Variant');
		const set =
			this.isSetReference(arg) ||
			this.isHostObject(null, arg) ||
			this.x.isObject(arg) ||
			(!!proc.resultType?.object && !proc.resultType.list && !proc.resultType.array);
		const { resultType } = proc;
		if (this.ctx.handwritten && resultType?.object && arg.type === 'Identifier')
			if (arg.name === 'undefined') return [`Set ${target} = Nothing`];
		const text = this.x.text(arg);
		// An object that may be undefined: Nothing in a Function As Object, Empty in a Variant.
		if (set && this.x.kindOf(arg)?.missing && !resultType?.object)
			return [unknownStore(this.x, target, arg, text)];
		if (set) return [`Set ${target} = ${this.x.asObject(arg, atom(text)).text}`];
		if (known || !this.ctx.handwritten) return [`${target} = ${text}`];
		return [unknownStore(this.x, target, arg, text)];
	}
}
