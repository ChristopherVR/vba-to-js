// Stores into arrays that VBA reads as copies: one inside a parsed JSON value, in a Dictionary or in
// a field of another object. `JsonStore` changes the copy and puts it back where it came from.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { stringOut } from '../syntax';
import { JSON_VALUE, typeNamed, VARIANT, type VbaType } from '../types';

const isMember = (e: B.Node): e is B.MemberExpression => e.type === 'MemberExpression';

/** An expression without the casts and parentheses around it. */
export const bare = (e: B.Node): B.Node =>
	/^(?:ParenthesizedExpression|TS(?:As|Satisfies)Expression|TSTypeAssertion)$/.test(e.type)
		? bare((e as B.ParenthesizedExpression).expression)
		: e;

/** A store or a change that VBA would make in a copy: into an array inside a parsed JSON value. */
export class JsonPlaces {
	constructor(private readonly x: ExpressionWriter) {}

	private isJson(e: B.Node): boolean {
		return this.x.kindOf(e)?.json === true;
	}

	/** Whether a member access is a part of a parsed value. */
	isPart(e: B.Node): e is B.MemberExpression {
		return e.type === 'MemberExpression' && this.isJson(e.object);
	}

	/** What an array method gives of a parsed array: a part of the value, or another such array. */
	resultType(e: B.CallExpression): VbaType | null {
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		if (callee.property.type !== 'Identifier' || !this.isJson(callee.object)) return null;
		return /^(?:at|concat|filter|find|findLast|pop|reverse|shift|slice|sort|splice|toReversed|toSorted)$/.test(
			callee.property.name,
		)
			? JSON_VALUE
			: null;
	}

	private isRecord(e: B.Node): boolean {
		return this.isJson(e) || this.x.kindOf(e)?.dict === 'record';
	}

	/**
	 * `o.list[0]`: an item of an array that a Dictionary or another object holds, which VBA reads
	 * as a copy.
	 */
	isCopied(e: B.Node): e is B.MemberExpression {
		if (!isMember(e) || this.named(e) || !this.x.ctx.handwritten) return false;
		let at = bare(e.object);
		while (isMember(at)) {
			const { object } = at;
			if (object.type === 'ThisExpression') return this.x.probe(at).includes('.');
			if (this.isRecord(object) || this.x.classOf(object) || this.isUnknown(object)) return true;
			if (!this.x.isArray(object)) return false;
			at = bare(object);
		}
		return false;
	}

	/** Whether nothing tells what a value is: an array, a Dictionary or an object of a class. */
	private isUnknown(e: B.Node): boolean {
		const at = bare(e);
		const { namespaces, hosts, imported } = this.x.ctx;
		if (at.type === 'Identifier')
			if (namespaces.has(at.name) || hosts.has(at.name) || imported.has(at.name)) return false;
			else if (!this.x.proc.lookup(at.name)) return false;
		const t = this.x.kindOf(at);
		return !t || (t.name === 'Variant' && !t.array && !t.list && !t.match && !t.big);
	}

	private isInside(e: B.MemberExpression): boolean {
		return this.isPart(e) || this.isCopied(e);
	}

	/** `counts[word]` of a record, which is read through a function VBA cannot store to. */
	private isItem(e: B.MemberExpression): boolean {
		return e.computed && this.isRecord(e.object);
	}

	/** The key of a part as VBA text. */
	private key(e: B.MemberExpression): string {
		return !e.computed && e.property.type === 'Identifier'
			? stringOut(e.property.name).text
			: this.x.text(e.property as B.Expression);
	}

	/** Whether the key is a name, so what holds the part is a Dictionary. */
	private named(e: B.MemberExpression): boolean {
		return !e.computed || this.x.isString(e.property);
	}

	/** `o("a")(1)`: a place a plain store reaches, as each part on the way is an object. */
	private direct(e: B.MemberExpression): string {
		const from = bare(e.object);
		const object = this.isPart(from) ? this.direct(from) : this.x.text(e.object);
		return `${object}(${this.key(e)})`;
	}

	/** The statement that stores a value (its text and node) into a part. */
	store(e: B.MemberExpression, value: B.Expression, text: string): string {
		if (this.named(e)) return this.x.store(this.direct(e), value, text);
		const path = [this.key(e)];
		let at = bare(e.object) as B.Expression;
		while (
			at.type === 'MemberExpression' &&
			(this.isRecord(at.object) || this.x.isArray(at.object) || this.isUnknown(at.object))
		) {
			path.unshift(this.key(at));
			at = bare(at.object) as B.Expression;
		}
		const call = this.x.ctx.generated.support.call('JsonStore');
		const target = this.x.text(at);
		if (/^[A-Za-z_]\w*$/.test(target)) return `${call} ${target}, ${text}, ${path.join(', ')}`;
		// A field is no variable VBA can change through a procedure: a copy is, and goes back.
		const copy = this.x.temp('parsed', VARIANT);
		this.x.before(() => {
			this.x.st.emit(this.x.store(copy, at, target, VARIANT));
			this.x.st.emit(`${call} ${copy}, ${text}, ${path.join(', ')}`);
		});
		return isMember(at) ? `If Not IsObject(${copy}) Then ${target} = ${copy}` : '';
	}

	/** Stores a changed copy of an array back where it came from; null when a plain store does it. */
	putBack(place: B.Expression, array: B.Expression, text: string): string | null {
		const e = bare(place);
		const member = isMember(e) && this.isRecord(e.object) ? e : null;
		if (this.isPart(e) || this.isCopied(e)) return this.store(e, array, text);
		return member && this.x.store(this.direct(member), array, text);
	}

	/** `p.n = v`, `p.list[0] += v`; null for another target or operator. */
	assignment(e: B.AssignmentExpression): string | null {
		if (!isMember(e.left) || /^(?:\?\?|\|\||&&)=$/.test(e.operator)) return null;
		if (!this.isInside(e.left) && (e.operator === '=' || !this.isItem(e.left))) return null;
		if (!e.left.computed && this.key(e.left) === '"length"')
			return this.x.unsupported(
				e,
				'The length of an array inside a parsed JSON value cannot be set in place: take the array into a variable, change it, and store it back',
			).text;
		const value =
			e.operator === '='
				? e.right
				: ({
						type: 'BinaryExpression',
						operator: e.operator.slice(0, -1),
						left: e.left,
						right: e.right,
						loc: e.loc,
					} as B.BinaryExpression);
		return this.putBack(e.left, value, this.x.text(value));
	}

	/** `p.n++` as a statement, or null. */
	update(e: B.UpdateExpression): string | null {
		if (!isMember(e.argument)) return null;
		if (!this.isInside(e.argument) && !this.isItem(e.argument)) return null;
		const next = {
			type: 'BinaryExpression',
			operator: e.operator === '++' ? '+' : '-',
			left: e.argument,
			right: { type: 'NumericLiteral', value: 1 },
			loc: e.loc,
		} as B.BinaryExpression;
		return this.putBack(e.argument, this.x.alias('', typeNamed('Double')), this.x.text(next));
	}

	/** What `delete p.a` removes from, and the key. */
	removal(e: B.MemberExpression): { object: string; key: string } {
		return {
			object: this.isPart(e.object) ? this.direct(e.object) : this.x.text(e.object),
			key: this.key(e),
		};
	}
}
