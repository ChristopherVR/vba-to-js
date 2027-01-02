// Variables of which nothing says the type, but that are used as a text is: as a key (`out[name]`) or
// for a method that only texts have (`name.endsWith('[]')`). They hold no array.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Binding, Use } from '../desugar/steps/bindings';
import type { Parents } from '../parents';

const TEXT =
	/^(?:charAt|charCodeAt|codePointAt|endsWith|localeCompare|match|normalize|padEnd|padStart|replace|replaceAll|split|startsWith|substr|substring|toLowerCase|toUpperCase|trim|trimEnd|trimStart)$/;

type Access = B.MemberExpression | B.OptionalMemberExpression;

const isAccess = (n: B.Node | undefined): n is Access =>
	n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression';

export class Texts {
	private readonly known = new Map<Binding, boolean>();

	constructor(private readonly parents: Parents) {}

	has(b: Binding): boolean {
		let is = this.known.get(b);
		if (is === undefined) {
			// (`typeof path === 'string' ? path.split('.') : path` has both.)
			is = b.uses.some((u) => this.isText(u)) && !b.uses.some((u) => this.isTested(u));
			this.known.set(b, is);
		}
		return is;
	}

	private around(n: B.Node): B.Node | undefined {
		let p = this.parents.of(n);
		while (p && plain(p) !== p) p = this.parents.of(p);
		return p;
	}

	private isText({ id }: Use): boolean {
		const p = this.around(id);
		if (!isAccess(p)) return false;
		if (p.computed) return plain(p.property) === id;
		const call = this.around(p);
		return (
			p.property.type === 'Identifier' &&
			TEXT.test(p.property.name) &&
			(call?.type === 'CallExpression' || call?.type === 'OptionalCallExpression') &&
			plain(call.callee) === p
		);
	}

	/** Whether the program asks what the variable holds, or gives it something else. */
	private isTested({ id, write }: Use): boolean {
		const p = this.around(id);
		if (write || (p?.type === 'UnaryExpression' && p.operator === 'typeof')) return true;
		if (p?.type === 'BinaryExpression') return p.operator === 'instanceof';
		const c = p?.type === 'CallExpression' ? p.callee : null;
		return (
			isAccess(c ?? undefined) &&
			(c as Access).property.type === 'Identifier' &&
			((c as Access).property as B.Identifier).name === 'isArray'
		);
	}
}
