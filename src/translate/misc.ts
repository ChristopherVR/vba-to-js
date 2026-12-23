// The remaining statements: calls, `Debug.Print`, `RaiseEvent`, and declarations inside a body
// (`Dim`, `Const`).
import type {
	CallStatement,
	ConstDeclaration,
	PrintStatement,
	RaiseEventStatement,
	VariableDeclaration,
} from 'vba-interpreter/lang';
import { STATIC_PROCEDURE } from '../bridge/names';
import { call, id, member, str, type Expr, type Stmt } from '../ts/ast';
import type { BodyTranslator } from './body';
import { readEarly } from './concatenation';
import { at } from './context';
import { declareVariable } from './locals';
import { canonicalErr } from './members';
import { textOperand, variantExpr } from './numeric-variant';

/** The parameters of `Collection.Add`, for named arguments. */
const COLLECTION_ADD = ['item', 'key', 'before', 'after'];

export class MiscTranslator {
	constructor(private readonly body: BodyTranslator) {}

	private get x() {
		return this.body.x;
	}

	private get ctx() {
		return this.body.ctx;
	}

	/** `Foo a, b`, `Call Foo(a, b)`, `obj.Method a`, `Err.Raise 5`. */
	callStatement(s: CallStatement): Stmt[] {
		const expr = this.callExpr(s);
		return expr ? [{ kind: 'expr', expr, at: at(s.span) }] : [];
	}

	private callExpr(s: CallStatement): Expr | null {
		const inv = this.ctx.bound.invocation(s);
		const calls = this.x.calls;
		const callee = s.callee;
		switch (inv?.kind) {
			case 'call': {
				const b = this.ctx.bound.binding(callee);
				const object = callee.kind === 'MemberAccess' ? calls.objectOf(callee) : null;
				const receiver = calls.receiver(
					inv.group,
					b?.kind === 'procedure' ? b.receiver : 'none',
					object,
				);
				const proc = inv.group.forAccess('call');
				if (!proc) break;
				const args = calls.args.forSite(inv.site, proc, s.args);
				return calls.invoke(inv.group, 'call', receiver, args, callee.kind === 'MemberAccess');
			}
			case 'library':
				return calls.libraries.call(inv, s.args, s);
			case 'declare':
				return call(id(this.ctx.valueName(inv.symbol.name)), calls.args.written(s.args));
			default:
				break;
		}
		if (callee.kind === 'MemberAccess') {
			const b = this.ctx.bound.binding(callee);
			if (b?.kind === 'errMember') {
				const err = this.x.helper('Err');
				return calls.objects.call(err, canonicalErr(b.name), calls.args.written(s.args));
			}
			// `Debug.Foo`, `Module1.Missing`: the qualifier is not an object.
			const assert = this.debugAssert(s);
			if (assert) return assert;
			const object = calls.objectOf(callee);
			if (!object) return this.x.notValue(callee, 'is not a procedure that can be called');
			const name = b?.kind === 'member' ? b.name : callee.member.name;
			if (s.args.some((a) => a.name !== null) && calls.fromHost(callee))
				return this.namedMemberCall(s, object, name);
			return calls.lateCall(object, name, callee, s.args, true);
		}
		const target = this.x.expr(callee);
		if (target.kind === 'call' && s.args.length === 0) return target;
		return call(
			target,
			calls.fromHost(callee) ? calls.args.host(s.args) : calls.args.written(s.args),
		);
	}

	/** A late-bound call with named arguments: Collection.Add is known, others are reported. */
	private namedMemberCall(s: CallStatement, object: Expr, name: string): Expr | null {
		if (name.toLowerCase() === 'add') {
			const args: Expr[] = [];
			s.args.forEach((a, i) => {
				const at = a.name ? COLLECTION_ADD.indexOf(a.name.name.toLowerCase()) : i;
				if (at >= 0 && a.value) args[at] = this.x.expr(a.value);
			});
			const filled = Array.from({ length: args.length }, (_, i) => args[i] ?? id('undefined'));
			return call(member(object, 'Add'), filled);
		}
		this.ctx.bag.warning(
			'unsupported',
			`Named arguments to the late-bound ${name} cannot be placed; the call raises error 445`,
			s.span,
		);
		return call(this.x.helper('notTranslated'), [str(this.x.sourceText(s).trim())]);
	}

	/** `Debug.Assert condition`; any other member of `Debug` is reported. */
	private debugAssert({ callee, args }: CallStatement): Expr | null {
		if (callee.kind !== 'MemberAccess' || !callee.object) return null;
		const b = this.ctx.bound.binding(callee.object);
		const [only] = args;
		if (
			b?.kind !== 'libraryObject' ||
			b.entry.name !== 'Debug' ||
			callee.member.name.toLowerCase() !== 'assert' ||
			args.length !== 1 ||
			!only?.value
		)
			return null;
		return call(member(this.x.helper('Debug'), 'Assert'), [this.x.cond(only.value)]);
	}

	/** `Debug.Print a; b, c;`: `Debug.Print(a, b, Debug.Zone, c, Debug.Keep)`. */
	debugPrint(s: PrintStatement): Stmt[] {
		const debug = this.x.helper('Debug');
		const args: Expr[] = [];
		const rest = (i: number) => s.items.slice(i + 1).map((other) => other.value);
		for (const [i, item] of s.items.entries()) {
			if (item.form === 'spc')
				args.push(call(this.x.helper('Spc'), item.value ? [this.x.long(item.value)] : []));
			else if (item.form === 'tab')
				args.push(call(this.x.helper('Tab'), item.value ? [this.x.long(item.value)] : []));
			else if (item.value)
				args.push(
					readEarly(
						this.x,
						s.channel === 'file'
							? variantExpr(this.x, item.value)
							: textOperand(this.x, item.value),
						item.value,
						rest(i),
					),
				);
			if (item.separator === ',') args.push(member(debug, 'Zone'));
		}
		const last = s.items.at(-1);
		if (last?.separator === ';') args.push(member(debug, 'Keep'));
		if (s.channel === 'file' && s.fileNumber)
			return [
				{
					kind: 'expr',
					expr: call(member(this.x.helper('VbaFiles'), 'Print'), [
						this.x.expr(s.fileNumber),
						...args,
					]),
					at: at(s.span),
				},
			];
		return [{ kind: 'expr', expr: call(member(debug, 'Print'), args), at: at(s.span) }];
	}

	/** `RaiseEvent Changed(x)`: `this.Changed.raise(x)`. */
	raiseEvent(s: RaiseEventStatement): Stmt[] {
		const event = this.ctx.facts.eventOf(this.ctx.module, s.name.name);
		const name = event?.name ?? s.name.name;
		const refs = (event && this.ctx.facts.eventRefs.get(event)) ?? new Set<number>();
		const args = s.args.map((a, i) => {
			if (!a.value) return id('undefined');
			return refs.has(i) ? this.x.calls.args.refs.reference(a.value) : this.x.expr(a.value);
		});
		const raise = call(member(this.x.calls.objects.get(id('this'), name, true), 'raise'), args);
		this.ctx.waits?.raises.add(raise);
		return [
			{
				kind: 'expr',
				expr: raise,
				at: at(s.span),
			},
		];
	}

	/** `Dim` in a body: declared here unless it was hoisted to the top of the procedure. */
	declaration(s: VariableDeclaration): Stmt[] {
		const out: Stmt[] = [];
		const proc = this.body.proc;
		for (const d of s.declarators) {
			// Preserve the position of nested statics and of statics whose width
			// depends on a Const declared earlier in the procedure.
			if (
				d.asClause?.fixedLength?.kind === 'Name' ||
				(!this.ctx.isClass &&
					s.keyword === 'Static' &&
					!proc.procedure.declaration.body.includes(s))
			) {
				const slot = proc.procedure.statics.find((l) => l.declaration === d);
				if (slot)
					out.push({
						kind: 'comment',
						text: ` ${STATIC_PROCEDURE} ${this.x.staticName(slot)}`,
						at: at(d.span),
					});
			}
			const sym = proc.procedure.locals.find((l) => l.declaration === d);
			if (!sym || proc.hoisted.has(sym)) continue;
			out.push(declareVariable(this.x, sym, proc.localName(sym)));
		}
		return out;
	}

	/** `Const` in a body. */
	constants(s: ConstDeclaration): Stmt[] {
		return s.declarators.map((d) => {
			const sym = this.body.proc.procedure.consts.find((c) => c.nameRef === d.name);
			const type = sym?.type ? this.ctx.types.ts(sym.type) : undefined;
			const value = sym?.type ? this.x.coerced(d.value, sym.type) : this.x.expr(d.value);
			return {
				kind: 'var',
				keyword: 'const',
				name: sym ? this.body.proc.localName(sym) : this.ctx.valueName(d.name.name),
				type: d.asClause ? type : undefined,
				init: value,
				at: at(d.span),
			};
		});
	}
}
