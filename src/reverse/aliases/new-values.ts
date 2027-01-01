// Whether a function that calls itself gives only arrays and objects that it has made, as a deep copy
// does: what two of its calls give is then never the same array.
import type * as B from '@babel/types';
import { find, isFunction } from '../desugar/rewrite';
import type { Binding } from '../desugar/steps/bindings';
import { plain } from './events';

const COPYING =
	/^(?:concat|entries|filter|flat|flatMap|from|keys|map|slice|split|toReversed|toSorted)$/;

/** What tells `typeof x !== 'object'` and the like: what is given back there is no array. */
const isKindTest = (n: B.Node): boolean => {
	if (n.type !== 'BinaryExpression' || !/^[!=]==?$/.test(n.operator)) return false;
	const [a, b] = [plain(n.left), plain(n.right)];
	return a.type === 'UnaryExpression' && a.operator === 'typeof' && b.type === 'StringLiteral';
};

export function givesNew(fn: B.Function, bindingOf: (e: B.Node) => Binding | undefined): boolean {
	const own = (n: B.Node): boolean => n === fn.body || !isFunction(n);
	const isParameter = (e: B.Node): boolean => {
		const b = e.type === 'Identifier' ? bindingOf(e) : undefined;
		return !!b && fn.params.includes(b.node as B.Identifier) && !b.uses.some((u) => u.write);
	};
	const isSelf = (e: B.Node): boolean => {
		const b = e.type === 'Identifier' ? bindingOf(e) : undefined;
		if (!b) return false;
		return b.node === fn || (b.node.type === 'VariableDeclarator' && b.node.init === fn);
	};
	const isNew = (at: B.Node | null | undefined, seen: ReadonlySet<Binding>): boolean => {
		if (!at) return true;
		const e = plain(at);
		switch (e.type) {
			case 'ArrayExpression':
			case 'ObjectExpression':
			case 'NewExpression':
			case 'BinaryExpression':
			case 'UnaryExpression':
			case 'TemplateLiteral':
				return true;
			case 'ConditionalExpression': {
				const parts = [e.consequent, e.alternate].map(plain);
				const isGuard = find(e.test, (n): n is B.Node => isKindTest(n)).length > 0;
				return parts.every((p) => isNew(p, seen) || (isGuard && isParameter(p)));
			}
			case 'CallExpression': {
				const { callee } = e;
				if (isSelf(callee)) return true;
				if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier')
					return false;
				if (COPYING.test(callee.property.name)) return true;
				// `keys.reduce((copy, k) => { ...; return copy; }, {})`
				return callee.property.name === 'reduce' && !!e.arguments[1] && isNew(e.arguments[1], seen);
			}
			case 'Identifier': {
				const b = bindingOf(e);
				if (e.name === 'undefined') return true;
				if (b?.fn !== fn || b.node.type !== 'VariableDeclarator' || seen.has(b)) return false;
				const inside = new Set([...seen, b]);
				const isStored = b.uses.some(
					({ parent: p, id, write }) =>
						!write &&
						((p.type === 'AssignmentExpression' && plain(p.right) === id) ||
							(p.type === 'CallExpression' && p.callee !== id)),
				);
				return (
					!isStored &&
					isNew(b.node.init, inside) &&
					b.uses.every(
						({ parent: p, write }) =>
							!write || (p.type === 'AssignmentExpression' && isNew(p.right, inside)),
					)
				);
			}
			default:
				return /Literal$/.test(e.type);
		}
	};
	if (fn.body.type !== 'BlockStatement') return isNew(fn.body, new Set());
	const guarded = new Set(
		find(fn.body, (n): n is B.IfStatement => n.type === 'IfStatement', own)
			.filter((s) => find(s.test, (n): n is B.Node => isKindTest(n)).length > 0)
			.flatMap((s) =>
				find(s.consequent, (n): n is B.ReturnStatement => n.type === 'ReturnStatement', own),
			),
	);
	// `if (o && typeof o === 'object') return { ... }; return o;`
	const last = fn.body.body.at(-1);
	if (guarded.size && last?.type === 'ReturnStatement') guarded.add(last);
	return find(fn.body, (n): n is B.ReturnStatement => n.type === 'ReturnStatement', own).every(
		(s) =>
			isNew(s.argument, new Set()) ||
			(guarded.has(s) && !!s.argument && isParameter(plain(s.argument))),
	);
}
