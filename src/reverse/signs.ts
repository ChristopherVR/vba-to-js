// Whether an index may be less than 0. TypeScript reads `text[-1]` as undefined, and Mid$ refuses it.
import type * as B from '@babel/types';
import { plain } from './array-changes';
import type { Binding } from './desugar/steps/bindings';
import type { Parents } from './parents';
import type { StaticTypes } from './static-types';

/** Methods that give their callback the place of an item, and as which parameter. */
const PLACES: Readonly<Record<string, number>> = {
	...{ map: 1, forEach: 1, filter: 1, flatMap: 1, some: 1, every: 1, find: 1, findIndex: 1 },
	...{ from: 1, reduce: 2, reduceRight: 2 },
};

const isNegative = (e: B.Node | null | undefined): boolean =>
	e?.type === 'UnaryExpression' && e.operator === '-';

export class Signs {
	constructor(
		private readonly types: StaticTypes,
		private readonly parents: Parents,
	) {}

	/**
	 * `i - 1`, `-1`, `x + dx`. One variable alone is taken as an index that is there, unless it
	 * starts below 0.
	 */
	mayBeNegative(index: B.Node): boolean {
		const e = plain(index);
		if (isNegative(e)) return true;
		if (e.type === 'Identifier') {
			const b = this.types.binding(e);
			return isNegative(this.startOf(b)) || (!!b && this.isGivenLess(b));
		}
		if (e.type !== 'BinaryExpression') return false;
		if (e.operator === '-') return true;
		if (e.operator !== '+') return false;
		const [a, b] = [plain(e.left), plain(e.right)];
		if (this.mayBeNegative(a) || this.mayBeNegative(b)) return true;
		const isOpen = (n: B.Node): boolean => n.type === 'Identifier' && !this.countsUp(n);
		return a.type !== 'NumericLiteral' && b.type !== 'NumericLiteral' && (isOpen(a) || isOpen(b));
	}

	/** Whether a call gives the parameter a number below 0: `at(-1)`. */
	private isGivenLess(b: Binding): boolean {
		const f = this.parents.functionOf(b.node);
		const at = f?.params.indexOf(b.node as B.Identifier) ?? -1;
		if (!f || at < 0) return false;
		const around = this.parents.of(f);
		const id =
			f.type === 'FunctionDeclaration'
				? f.id
				: around?.type === 'VariableDeclarator'
					? around.id
					: null;
		const uses = (id && this.types.binding(id)?.uses) ?? [];
		return uses.some((u) => {
			const p = this.parents.of(u.id);
			return p?.type === 'CallExpression' && p.callee === u.id && isNegative(p.arguments[at]);
		});
	}

	private startOf(b: Binding | undefined): B.Node | null | undefined {
		return b?.node.type === 'VariableDeclarator' && b.node.id.type === 'Identifier'
			? b.node.init
			: null;
	}

	/** Whether a variable starts at 0 or above and only gets larger, or is the place of an item. */
	private countsUp(id: B.Node): boolean {
		const b = this.types.binding(id);
		if (!b) return false;
		const f = this.parents.functionOf(b.node);
		const at = f?.params.indexOf(b.node as B.Identifier) ?? -1;
		if (f && at >= 0) {
			const call = this.parents.of(f);
			const c = call?.type === 'CallExpression' ? call.callee : null;
			const name = c?.type === 'MemberExpression' && c.property.type === 'Identifier';
			return !!name && PLACES[(c.property as B.Identifier).name] === at;
		}
		const isNatural = (e: B.Node | null | undefined): boolean => {
			const v = e && plain(e);
			return (
				v?.type === 'NumericLiteral' ||
				(v?.type === 'MemberExpression' &&
					!v.computed &&
					(v.property as B.Identifier).name === 'length')
			);
		};
		if (!isNatural(this.startOf(b))) return false;
		return b.uses.every((u) => {
			if (!u.write) return true;
			const p = this.parents.of(u.id);
			if (p?.type === 'UpdateExpression') return p.operator === '++';
			return p?.type === 'AssignmentExpression' && /^\+?=$/.test(p.operator) && isNatural(p.right);
		});
	}
}
