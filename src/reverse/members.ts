// Member and index expressions on the way back: `x.value` of a `Ref` cell is `x`, a member of a
// `With` alias is `.Member`, `host.Range` is `Range`, `Mod.Name` and enum members keep their
// qualifier only where VBA needs one, `this.x` is `x` (or `Me.x` where a local shadows it), and
// `a[i][j]` is `a(i, j)`. Members with a substitute (`xs.length`, `Math.PI`, `obj.key` of a
// Dictionary, `s[i]` of a string) are asked of the substitutes first.
import type * as B from '@babel/types';
import type { Made } from './desugar/rewrite';
import { vbaMember } from '../bridge/names';
import { isCellAddress } from '../bridge/vba-names';
import { declaredNames, vbaIdentifier } from './own-names';
import type { ExpressionWriter } from './expressions';
import { isSupportName } from './support';
import { PREC, atom, wrap, type Out } from './syntax';
import { isString } from './vba-types';

const lower = (s: string): string => s.toLowerCase();

export class MemberWriter {
	constructor(private readonly x: ExpressionWriter) {}

	private get proc() {
		return this.x.proc;
	}

	private get ctx() {
		return this.x.ctx;
	}

	member(at: B.MemberExpression | B.OptionalMemberExpression): Out {
		const e = this.x.types.named(at);
		// A character that may not be there (see `LooseItems`).
		if (this.isLoose(e)) return this.index(e);
		const substituted = this.x.sub.member(e);
		if (substituted) return substituted;
		const evaluated = this.evaluated(e);
		if (evaluated) return evaluated;
		if (e.computed) return this.index(e);
		const prop =
			e.property.type === 'Identifier'
				? this.ctx.interfaceMember(e.property.name, e.object.type === 'ThisExpression')
				: this.x.text(e.property);
		const o = e.object;
		if (o.type !== 'Identifier' && this.x.calls.isWithSubject(o))
			return atom(`.${vbaMember(prop)}`);
		if (o.type === 'Identifier') {
			const v = this.proc.lookup(o.name);
			if (!v && lower(o.name) === 'debug' && ['print', 'assert'].includes(lower(prop)))
				return atom(`Debug.${prop}`);
			if (v?.ref && prop === 'value') return atom(this.x.name(o.name));
			const imported = this.ctx.imported.get(o.name);
			if (
				!v &&
				imported &&
				prop === 'value' &&
				this.ctx.program.modules.get(lower(imported.module))?.variables.get(lower(imported.name))
					?.ref
			)
				return atom(this.x.name(o.name));
			if (this.proc.withs.at(-1) === o.name) return atom(`.${vbaMember(prop)}`);
			if (this.ctx.hosts.has(o.name))
				return atom(
					this.ctx.isDocument && lower(prop) === lower(this.ctx.info.name)
						? 'Me'
						: vbaIdentifier(prop),
				);
			const ns = this.ctx.namespaces.get(o.name);
			if (ns && (!this.ctx.handwritten || !v)) {
				const own = this.ctx.isDocument && ns === this.ctx.info.name;
				return atom(`${own ? 'Me' : ns}.${vbaMember(prop)}`);
			}
			if (this.ctx.program.enums.has(lower(o.name)) && (!v || !this.proc.spelled(v, o.name)))
				return this.enumMember(o.name, prop);
		}
		// `K.Mode.K_On`, where a variable `k` or a function `K` hides the module, or K is a class.
		if (
			o.type === 'MemberExpression' &&
			!o.computed &&
			o.object.type === 'Identifier' &&
			o.property.type === 'Identifier' &&
			this.ctx.namespaces.has(o.object.name) &&
			this.ctx.program.enums.has(lower(o.property.name)) &&
			(this.proc.lookup(o.object.name) ||
				this.ctx.namespaces.get(o.object.name) !== o.object.name ||
				(!this.ctx.handwritten && this.ctx.program.classes.has(lower(o.object.name))))
		)
			return this.enumMember(o.property.name, prop);
		// `this.Tick_item.value`: a Static local declared As New.
		if (
			prop === 'value' &&
			o.type === 'MemberExpression' &&
			!o.computed &&
			o.object.type === 'ThisExpression' &&
			o.property.type === 'Identifier'
		) {
			const local = this.proc.locals.get(lower(o.property.name));
			if (local?.isStatic && local.ref) return atom(local.vbaName);
		}
		if (o.type === 'ThisExpression') {
			if (this.ctx.handwritten && prop === 'constructor')
				return this.x.unsupported(
					e,
					'this.constructor has no VBA form in a class that others extend: name the class',
				);
			return this.own(prop);
		}
		// `refIndex(v, 0).value`: the value of an element whose array the call locks.
		if (
			prop === 'value' &&
			o.type === 'CallExpression' &&
			this.x.calls.helperName(o.callee) === 'refIndex'
		)
			return this.x.write(o);
		return atom(`${this.owner(o)}.${vbaMember(prop)}`);
	}

	/** A member of an enum, by the shortest name that no variable hides. */
	private enumMember(name: string, prop: string): Out {
		const { enumMembers, enumModules, modules } = this.ctx.program;
		const module = enumModules.get(lower(name));
		const ambiguous =
			(enumMembers.get(lower(prop)) ?? 0) > 1 ||
			this.proc.hides(prop) ||
			this.isMember(prop) ||
			this.isDeclared(prop) ||
			((this.ctx.handwritten || module !== this.ctx.info.name) && this.isShared(prop));
		if (!ambiguous) return atom(vbaIdentifier(prop));
		// (`LegalNames` finds the names Excel refuses by their brackets.)
		const own = this.ctx.handwritten ? vbaIdentifier(prop) : vbaMember(prop);
		const member = `${vbaIdentifier(name)}.${own}`;
		// `Dim color As Color`: the variable hides the enum, which its module names.
		// (One that the procedure declares further on hides it too.)
		const isHidden = this.proc.hides(name) || this.isMember(name) || this.isDeclared(name);
		if (!isHidden || !module) return atom(member);
		// (Excel refuses a variable declared after `Module.Op.Add` where the enum is `Op`.)
		const isOne = (enumMembers.get(lower(prop)) ?? 0) < 2;
		const isPlain = [...modules.values()].some(
			(m) => lower(m.name) === lower(module) && !m.functions.has(lower(prop)),
		);
		return atom(
			this.ctx.handwritten && isOne && isPlain ? `${module}.${own}` : `${module}.${member}`,
		);
	}

	/** Whether the class has a member of a name: `Pop` is its method `pop` there, not `Op.Pop`. */
	private isMember(name: string): boolean {
		return this.ctx.info.cls?.members.has(lower(name)) ?? false;
	}

	/** Whether a procedure of any module has a name, which is then ambiguous without its owner. */
	private isShared(name: string): boolean {
		const all = [...this.ctx.program.modules.values()];
		return isSupportName(name) || all.some((m) => m.functions.has(lower(name)));
	}

	/** Whether a function of a hand-written file has a variable of a name, which hides an enum's. */
	private isDeclared(name: string): boolean {
		const { program } = this.ctx.info.source;
		return this.ctx.handwritten && !!program && declaredNames(program).has(lower(name));
	}

	/** The object a member is read from: `new C()` needs a variable, as `(New C).m` is no VBA. */
	private owner(o: B.Expression | B.Super): string {
		const object = this.x.write(o);
		if (!this.ctx.handwritten || !/^New \w+$/.test(object.text)) return wrap(object, PREC.atom);
		const made = this.x.temp('made', this.x.kindOf(o));
		this.x.before(() => this.x.st.emit(`Set ${made} = ${object.text}`));
		return made;
	}

	/** A member of the instance itself, which `Me.` reaches only when it is Public. */
	own(prop: string): Out {
		const local = this.proc.locals.get(lower(prop));
		if (local?.isStatic) return atom(local.vbaName);
		// A local of the same VBA name hides the field (a renamed one does not).
		const name = vbaIdentifier(prop);
		// (So does one of another block: VBA has one scope for the procedure.)
		const shadowed =
			(local !== undefined && lower(local.vbaName) === lower(name)) ||
			(this.ctx.handwritten && this.proc.isLocal(name));
		// A name a form does not declare is its host object's.
		const undeclared =
			this.ctx.isForm && !this.ctx.info.cls?.members.has(lower(prop)) && !this.ctx.handwritten;
		if (shadowed || undeclared) return atom(`Me.${vbaMember(prop)}`);
		if (this.ctx.handwritten) this.proc.ownFields.add(lower(name));
		return atom(name);
	}

	/** `host['A1']`, `sheet['Rate']`: a name for the application to evaluate, `[A1]` in VBA. */
	private evaluated(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		const { object: o, property: p } = e;
		if (this.ctx.handwritten || o.type === 'Super') return null;
		if (e.computed)
			return p.type === 'StringLiteral' && !/[[\]\r\n]/.test(p.value)
				? atom(`${this.x.calls.qualifier(o)}[${p.value}]`)
				: null;
		const host = o.type === 'Identifier' && this.ctx.hosts.has(o.name) && !this.proc.lookup(o.name);
		return host && p.type === 'Identifier' && isCellAddress(p.name) ? atom(`[${p.name}]`) : null;
	}

	/** Whether an item may not be there, of what turned out to be an array or a text. */
	private isLoose(e: B.MemberExpression | B.OptionalMemberExpression): boolean {
		if (!this.ctx.handwritten) return false;
		const object = e.object as B.Expression;
		if ((e as Made).asked) {
			const t = this.x.kindOf(object);
			if (isString(t) && !t?.array) return true;
		}
		if (!(e as Made).loose) return false;
		return !(e as Made).open || !(this.x.types.isUnknown(object) || this.x.kindOf(object)?.dict);
	}

	/** `a[i][j]` is `a(i, j)`: nested indexes of a translated array are one multi-index. */
	private index(e: B.MemberExpression | B.OptionalMemberExpression): Out {
		if (this.isLoose(e)) {
			const t = this.x.kindOf(e.object as B.Expression);
			const isText = t?.plain || (t?.name === 'String' && !t.array);
			const item = this.ctx.generated.support.call(isText && !t.list ? 'StrItem' : 'ArrayItem');
			return atom(`${item}(${this.x.text(e.object)}, ${this.x.text(e.property as B.Expression)})`);
		}
		if ((e as Made).read && this.ctx.handwritten) {
			const [object, key] = [e.object as B.Expression, e.property as B.Expression];
			const t = this.x.kindOf(object);
			if (t?.plain && !t.list)
				return this.x.sub.library.strings.index(this.x.write(object), key, e);
			if (this.x.types.isUnknown(object))
				return atom(
					`${this.ctx.generated.support.call('ItemOf')}(${this.x.text(object)}, ${this.x.text(key)})`,
				);
		}
		const indices: string[] = [];
		let base: B.Expression = e;
		while (
			(base.type === 'MemberExpression' || base.type === 'OptionalMemberExpression') &&
			base.computed &&
			// A hand-written array of arrays is a Variant array whose items are arrays: `a(i)(j)`.
			!(base !== e && this.ctx.handwritten)
		) {
			indices.unshift(this.x.text(base.property));
			base = base.object;
			if (base.type === 'TSNonNullExpression') base = base.expression;
		}
		// Late bound, `o.items(0)` gives the member an argument (error 451): `o.items()(0)` reads it first.
		const text = wrap(this.x.write(base), PREC.atom);
		const late = this.isLateMember(base) && /\.\w+$/.test(text);
		const read = late ? '()' : this.x.sub.held.gap(base, text) || this.x.gap(base, text);
		return atom(`${text}${read}(${indices.join(', ')})`);
	}

	private isLateMember(e: B.Expression): boolean {
		if (!this.ctx.handwritten || e.type !== 'MemberExpression' || e.computed) return false;
		const { object } = e;
		if (object.type === 'ThisExpression' || object.type === 'Super') return false;
		if (object.type === 'Identifier' && !this.proc.lookup(object.name)) return false;
		const t = this.x.kindOf(object);
		return !t || (!t.dict && (t.name === 'Object' || t.name === 'Variant'));
	}
}
