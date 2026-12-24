// What `fetch` answers: the request object of the support module, whose `Status` and `responseText`
// the members of a Response read. The body was read when the request ended, so `text()` and `json()`
// give it at once, any number of times.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { atom, PREC, wrap, type Out } from '../syntax';
import { JSON_VALUE, typeNamed, type VbaType } from '../types';

type Member = B.MemberExpression | B.OptionalMemberExpression;

const nameOf = (e: Member): string =>
	!e.computed && e.property.type === 'Identifier' ? e.property.name : '';

export class Responses {
	constructor(private readonly x: ExpressionWriter) {}

	private is(e: B.Node): boolean {
		return this.x.kindOf(e)?.response === true;
	}

	/** The response whose `headers` an expression is. */
	private headersOf(e: B.Node): B.Expression | null {
		return e.type === 'MemberExpression' && nameOf(e) === 'headers' && this.is(e.object)
			? (e.object as B.Expression)
			: null;
	}

	member(e: Member): Out | null {
		if (!this.is(e.object)) return null;
		const r = wrap(this.x.write(e.object), PREC.atom);
		switch (nameOf(e)) {
			case 'status':
				return atom(`${r}.Status`);
			case 'statusText':
				return atom(`${r}.statusText`);
			case 'ok':
				return atom(`(${r}.Status >= 200 And ${r}.Status <= 299)`);
			default:
				return this.x.unsupported(
					e,
					'This member of a Response has no VBA form: status, statusText, ok, headers.get, headers.has, text() and json() have one',
				);
		}
	}

	call(e: B.CallExpression): Out | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression') return null;
		const name = nameOf(c);
		const { support } = this.x.ctx.generated;
		const of = this.headersOf(c.object);
		if (of && (name === 'get' || name === 'has') && e.arguments[0]) {
			const header = `${support.call('FetchHeader')}(${this.x.text(of)}, ${this.x.text(e.arguments[0] as B.Expression)})`;
			return name === 'get' ? atom(header) : { text: `Not IsNull(${header})`, prec: PREC.not };
		}
		if (!this.is(c.object)) return null;
		const body = `${wrap(this.x.write(c.object), PREC.atom)}.responseText`;
		if (name === 'text') return atom(body);
		if (name === 'json') return atom(`${support.call('JsonParse')}(${body})`);
		return this.x.unsupported(
			e,
			`${name}() of a Response has no VBA form: read it with text() or json()`,
		);
	}

	type(e: B.Node): VbaType | null {
		if (e.type === 'CallExpression') {
			const c = e.callee;
			if (c.type !== 'MemberExpression') return null;
			if (this.headersOf(c.object)) return nameOf(c) === 'has' ? typeNamed('Boolean') : null;
			if (!this.is(c.object)) return null;
			return nameOf(c) === 'json' ? JSON_VALUE : typeNamed('String');
		}
		if (e.type !== 'MemberExpression' || !this.is(e.object)) return null;
		return (
			{ status: typeNamed('Long'), ok: typeNamed('Boolean'), statusText: typeNamed('String') }[
				nameOf(e) as 'ok'
			] ?? null
		);
	}
}
