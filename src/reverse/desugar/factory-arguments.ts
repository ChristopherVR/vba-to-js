// What a class factory says once its arguments are known (see class-factories.ts): `props.init` of a
// literal is its value, and a test of a member that the literal lacks is false.
import type * as B from '@babel/types';
import { isMember, memberName, nameOf } from './constructor-bodies';
import { copyOf, find, id, isFunction, keyName, rewrite } from './rewrite';

export const isLiteral = (n: B.Node | null | undefined): n is B.ObjectExpression =>
	n?.type === 'ObjectExpression' &&
	n.properties.every((p) => p.type !== 'SpreadElement' && keyName(p) !== null);

const isMissing = (n: B.Node): boolean => nameOf(n) === 'undefined';

/** What every object has, its own or not. */
const INHERITED = /^(?:constructor|hasOwnProperty|toString|toLocaleString|valueOf|isPrototypeOf)$/;

/** Whether a value is true in a test; null when that is only known when it runs. */
function truth(n: B.Node): boolean | null {
	if (isMissing(n) || n.type === 'NullLiteral') return false;
	if (n.type === 'BooleanLiteral') return n.value;
	if (n.type === 'ObjectExpression' || n.type === 'ArrayExpression' || isFunction(n)) return true;
	return null;
}

const asValue = (p: B.ObjectExpression['properties'][number]): B.Expression =>
	p.type === 'ObjectMethod'
		? ({ ...p, type: 'FunctionExpression', id: null } as unknown as B.Expression)
		: ((p as B.ObjectProperty).value as B.Expression);

const boolean = (value: boolean): B.Expression =>
	({ type: 'BooleanLiteral', value }) as B.Expression;

/** `has` of `o.hasOwnProperty('has')`, `_.has(o, 'has')` and `Object.hasOwn(o, 'has')`, with `o`. */
function asked(n: B.Node): { of: B.Node; name: string } | null {
	if (n.type === 'BinaryExpression' && n.operator === 'in')
		return n.left.type === 'StringLiteral' ? { of: n.right, name: n.left.value } : null;
	if (n.type !== 'CallExpression' || !isMember(n.callee)) return null;
	const how = memberName(n.callee);
	const [a, b] = n.arguments;
	if (how === 'hasOwnProperty' && a?.type === 'StringLiteral')
		return { of: n.callee.object, name: a.value };
	const isHas = (how === 'has' || how === 'hasOwn') && b?.type === 'StringLiteral';
	return isHas && a ? { of: a, name: b.value } : null;
}

/** How the members of what a call gives are read. */
class MemberReads {
	private readonly inside: ReadonlySet<B.Node>;
	private readonly all: readonly B.MemberExpression[];
	private readonly written = new Set<string>();
	private readonly copied = new Set<B.Node>();

	constructor(
		private readonly body: B.Node,
		given: ReadonlyMap<string, B.Expression>,
	) {
		this.all = find(body, (n): n is B.MemberExpression => isMember(n)).filter((n) =>
			given.has(nameOf(n.object) ?? ''),
		);
		const functions = find(body, (n): n is B.Function => isFunction(n));
		this.inside = new Set(functions.flatMap((f) => find(f.body, isMember)));
		rewrite(body, (n, parent, key) => {
			const isStored =
				(key === 'left' && /^(?:Assignment|For)/.test(parent?.type ?? '')) ||
				parent?.type === 'UpdateExpression' ||
				(parent?.type === 'UnaryExpression' && parent.operator === 'delete');
			if (isMember(n) && isStored) this.written.add(nameOf(n.object) ?? '');
			// `Object.assign(C, props.statics)` takes what is in it.
			if (n.type !== 'CallExpression' || !isMember(n.callee)) return;
			if (/^(?:assign|extend)$/.test(memberName(n.callee) ?? ''))
				for (const a of n.arguments.slice(1)) this.copied.add(a);
		});
	}

	/** Whether a member is read where it stands: what it holds may change, or is one object for all. */
	isKept(n: B.Node, of: string, name: string, isSame: boolean): boolean {
		if (this.written.has(of)) return true;
		if (isSame || this.copied.has(n)) return false;
		if (this.inside.has(n)) return true;
		const count = this.all.filter((x) => nameOf(x.object) === of && memberName(x) === name).length;
		const whole = find(this.body, (x): x is B.Identifier => nameOf(x) === of).length;
		return count > 1 || whole > this.all.filter((x) => nameOf(x.object) === of).length;
	}
}

/** Writes what a literal stands for where its members are read, and drops tests that are known. */
export function settle(
	body: B.BlockStatement,
	given: ReadonlyMap<string, B.Expression>,
	isFixed: (e: B.Expression) => boolean,
): void {
	const value = (n: B.Node): B.Expression | undefined => given.get(nameOf(n) ?? '');
	const memberOf = (o: B.ObjectExpression, name: string): B.Node | undefined =>
		o.properties.find((p) => keyName(p) === name);
	const isGiven = (n: B.Node, parent: B.Node | null): boolean =>
		given.has(nameOf(n) ?? '') && !(parent && isMember(parent) && parent.property === n);
	for (let guard = 0; guard < 20; guard++) {
		let isChanged = false;
		const to = (n: B.Node): B.Node => ((isChanged = true), n);
		const reads = new MemberReads(body, given);
		rewrite(body, (n, parent) => {
			const question = asked(n);
			const of = question && value(question.of);
			if (question && isLiteral(of)) return to(boolean(!!memberOf(of, question.name)));
			if (isMember(n) && !(parent?.type === 'AssignmentExpression' && parent.left === n)) {
				const o = value(n.object);
				const name = memberName(n);
				const m = isLiteral(o) && name !== null ? memberOf(o, name) : undefined;
				if (isLiteral(o) && name !== null && (m || !INHERITED.test(name))) {
					const v = m ? asValue(m as B.ObjectProperty) : id('undefined');
					const isSame = isFixed(v) || isFunction(v);
					if (reads.isKept(n, nameOf(n.object) as string, name, isSame)) return undefined;
					return to(copyOf(v));
				}
			}
			if (n.type === 'LogicalExpression' && n.operator !== '??') {
				const left = isGiven(n.left, n) ? truth(value(n.left) as B.Node) : truth(n.left);
				if (left !== null) return to(left === (n.operator === '&&') ? n.right : n.left);
			}
			if (n.type === 'UnaryExpression' && n.operator === '!') {
				const t = isGiven(n.argument, n) ? truth(value(n.argument) as B.Node) : truth(n.argument);
				if (t !== null) return to(boolean(!t));
			}
			if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
				const t = isGiven(n.test, n) ? truth(value(n.test) as B.Node) : truth(n.test);
				if (t !== null)
					return to((t ? n.consequent : n.alternate) ?? ({ type: 'EmptyStatement' } as B.Node));
			}
			return undefined;
		});
		if (!isChanged) break;
	}
	body.body = body.body.flatMap((s) =>
		s.type === 'EmptyStatement' ? [] : s.type === 'BlockStatement' ? s.body : [s],
	);
}
