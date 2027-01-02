// Destructuring as a temporary and one assignment per part. `const { a, b: c = 1 } = o` keeps `o`
// in a temporary (unless it is a variable), then `a = t("a")` and `c` is `t("c")`, or 1 when that
// is Empty or Null; `const [x, ...rest] = xs` is `x = t(0)` and `rest = TsSupport.ArraySlice(t, 1)`;
// `[a, b] = [b, a]` builds the right side first, so a swap works. A part of an object whose type
// is not known is read with `TsSupport.Prop`, which reads a Dictionary's item or an object's
// property by name. Everything is written before the statement, in order.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { ExpressionWriter } from '../expressions';
import { stringOut } from '../syntax';
import { iteratedOf } from '../shapes';
import { listable } from './shown-fields';
import { isString, listType, typeNamed, VARIANT, type VbaType } from '../vba-types';

const ident = (name: string): B.Identifier => ({ type: 'Identifier', name }) as B.Identifier;

/** `found?.map(Number) ?? []`, where there may be no item for a part. */
const mayBeEmpty = (n: B.Node): boolean => {
	const e = plain(n);
	return (
		e.type === 'LogicalExpression' &&
		e.operator !== '&&' &&
		plain(e.right).type === 'ArrayExpression'
	);
};

export class DestructureWriter {
	constructor(private readonly x: ExpressionWriter) {}

	private get st() {
		return this.x.st;
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	/** `const { a, b } = value` in a body. */
	declaration(_s: B.VariableDeclaration, d: B.VariableDeclarator, _lines: string[]): void {
		if (!d.init) {
			this.x.ctx.unsupported(d, 'A destructuring declaration needs a value');
			return;
		}
		this.x.ctx.substitute(d.id, 'Destructuring is a temporary and one assignment per part');
		const init = d.init;
		this.x.before(() => {
			const source = this.hold(init, d.id.type === 'ArrayPattern');
			this.unpack(d.id as B.ObjectPattern | B.ArrayPattern, source.text, source.type, true);
		});
	}

	/** `[a, b] = [b, a]`: the right side first, then each part. */
	assignment(e: B.AssignmentExpression): string[] {
		const pattern = e.left;
		if (pattern.type !== 'ObjectPattern' && pattern.type !== 'ArrayPattern') {
			this.x.ctx.unsupported(e, `An assignment to a ${pattern.type} has no VBA form`);
			return [];
		}
		this.x.ctx.substitute(
			e,
			'A destructuring assignment is a temporary and one assignment per part',
		);
		this.x.before(() => {
			const source = this.hold(e.right, pattern.type === 'ArrayPattern', true);
			this.unpack(pattern, source.text, source.type, false);
		});
		return [];
	}

	/** Whether the value held last may have no items, and nothing tells what it is. */
	private isOpen = false;

	/** A value read more than once: a variable as it is, else a temporary holding it. */
	private hold(
		e: B.Expression,
		isArray: boolean,
		always = false,
	): { text: string; type: VbaType | null } {
		if (isArray) e = this.x.sub.inside.inside(e);
		const type = this.x.kindOf(e);
		const text = this.x.text(e);
		this.isOpen = isArray && !type && mayBeEmpty(e);
		if (!always && this.x.isVariable(e, text)) return { text, type };
		const t = this.x.temp('parts', type?.object && !type.list && !type.array ? type : null);
		this.st.emit(this.x.store(t, e, text, type));
		this.x.proc.bind(t, { vbaName: t, type: type ?? VARIANT, ref: false });
		return { text: t, type };
	}

	/**
	 * Writes the parts of a pattern from `source` (VBA text): declared as new locals, or stored
	 * into existing targets.
	 */
	unpack(
		pattern: B.ObjectPattern | B.ArrayPattern,
		source: string,
		type: VbaType | null,
		declared = true,
	): void {
		if (pattern.type === 'ArrayPattern' && this.x.ctx.handwritten) {
			const items = this.items(source, type);
			if (items) {
				source = this.x.temp('parts', null);
				this.st.emit(`${source} = ${items.text}`);
				type = items.type;
			}
		}
		const holder = this.x.alias(source, type);
		const { isOpen } = this;
		// (Plain JavaScript says nowhere that a row may be shorter than what it is taken apart into.)
		const isUnsaid = this.x.types.isUnknown(holder) && this.x.ctx.program.untyped.size > 0;
		this.isOpen = false;
		if (pattern.type === 'ArrayPattern') {
			pattern.elements.forEach((el, i) => {
				if (!el) return;
				if (el.type === 'RestElement') {
					const items = this.x.sub.regexps.items(holder) ?? source;
					const rest = `${this.support.call('ArraySlice')}(${items}, ${i})`;
					const held = type?.list ? listType(type.list) : null;
					this.target(el.argument, this.x.alias(rest, held), rest, declared);
					return;
				}
				const read: B.Expression = {
					type: 'MemberExpression',
					object: holder,
					property: { type: 'NumericLiteral', value: i } as B.NumericLiteral,
					computed: true,
					// `const [name, value] = line.split('=')`: there may be no second part.
					loose: !!type?.list && !type.shape?.field(String(i)),
					read: isOpen || isUnsaid,
				} as B.Node as B.MemberExpression;
				this.part(el, read, declared);
			});
			return;
		}
		/** The keys read so far, as VBA. */
		const taken: string[] = [];
		for (const p of pattern.properties) {
			if (p.type === 'RestElement') {
				// (Of an object of a class, the fields.)
				const isOpen =
					!type ||
					type.name === 'Variant' ||
					this.x.ctx.program.classes.has(type.name.toLowerCase());
				const all = isOpen ? listable(this.x.ctx, source) : source;
				const rest = `${this.support.call('ObjectWithout')}(${[all, ...taken].join(', ')})`;
				this.target(p.argument, this.x.alias(rest, null), rest, declared);
				continue;
			}
			const key =
				p.key.type === 'Identifier' && !p.computed
					? p.key.name
					: p.key.type === 'StringLiteral'
						? p.key.value
						: null;
			if (key === null) {
				// `{ [id]: gone, ...rest }`: the key is read once, before the part.
				const at = this.x.temp('key', null);
				this.st.emit(this.x.store(at, p.key, this.x.text(p.key as B.Expression), null));
				taken.push(at);
				const read = this.x.alias(`${this.support.call('Prop')}(${source}, ${at})`, null);
				this.part(p.value as B.LVal, read, declared);
				continue;
			}
			taken.push(stringOut(key).text);
			const known =
				// (`Me.key`: the variable that is declared hides the field.)
				source === 'Me' ||
				type?.dict ||
				type?.match ||
				type?.json ||
				type?.base ||
				this.x.classOf(holder);
			const read: B.Expression = known
				? ({
						type: 'MemberExpression',
						object: holder,
						property: ident(key),
						computed: false,
					} as B.MemberExpression)
				: // (A list and a text have one too.)
					this.x.alias(
						`${this.support.call(key === 'length' ? 'GetMember' : 'Prop')}(${source}, ${stringOut(key).text})`,
						null,
					);
			this.part(p.value as B.LVal, read, declared);
		}
	}

	/** What `[a, b] = value` takes apart when the value is no array: letters, entries or keys. */
	private items(source: string, type: VbaType | null): { text: string; type: VbaType } | null {
		if (isString(type) && !type?.list && !type?.array)
			return {
				text: `${this.support.call('StrLetters')}(${source})`,
				type: listType(typeNamed('String')),
			};
		if (type?.dict !== 'map' && type?.dict !== 'set') return null;
		const text =
			type.dict === 'map' ? `${this.support.call('Entries')}(${source})` : `${source}.Keys`;
		return { text, type: listType(iteratedOf(type) ?? VARIANT) };
	}

	/** One part: a default when it is missing, a nested pattern, or a target. */
	private part(el: B.LVal | B.Node, read: B.Expression, declared: boolean): void {
		let value = read;
		let target = el;
		if (target.type === 'AssignmentPattern') {
			value = {
				type: 'LogicalExpression',
				operator: '??',
				left: read,
				right: target.right,
			} as B.LogicalExpression;
			target = target.left;
		}
		if (target.type === 'ObjectPattern' || target.type === 'ArrayPattern') {
			const t = this.x.temp('parts', null);
			this.st.emit(this.x.store(t, value, this.x.text(value), null));
			this.unpack(target, t, this.x.kindOf(value), declared);
			return;
		}
		this.target(target as B.LVal, value, this.x.text(value), declared);
	}

	/** Stores a part into a new local (or a closure's field) or an existing target. */
	private target(target: B.LVal, value: B.Expression, text: string, declared: boolean): void {
		if (target.type !== 'Identifier') {
			const held = this.x.sub.held.assignment({
				type: 'AssignmentExpression',
				operator: '=',
				left: target,
				right: value,
				loc: target.loc,
			} as B.AssignmentExpression);
			const { json } = this.x.sub.collections;
			const stored =
				held ??
				json.putBack(target as B.Expression, value, text) ??
				this.x.store(this.x.text(target as B.Expression), value, text, null);
			for (const line of stored.split('\n')) this.st.emit(line);
			return;
		}
		if (!declared) {
			this.st.emit(this.x.store(this.x.text(target), value, text, this.x.kindOf(target)));
			return;
		}
		// The variable is a Variant, but what is known of an object in it still tells its members.
		const known = this.x.kindOf(value);
		const type = known && !known.array ? known : VARIANT;
		const captured = this.x.sub.lambdas.env.capturedField(target);
		if (captured) {
			this.x.proc.bind(target.name, { vbaName: captured, type, ref: false });
			this.st.emit(this.x.store(captured, value, text, null));
			return;
		}
		const { name, dim } = this.x.proc.localName(target.name, 'Variant');
		if (dim) this.st.emit(`Dim ${name} As Variant`);
		this.x.proc.bind(target.name, { vbaName: name, type, ref: false });
		this.st.emit(this.x.store(name, value, text, null));
	}
}
