// `(lists[key] || (lists[key] = [])).push(x);` stores a list where there is none and changes it. As
// two statements the list has one name, `lists[key]`, and VBA changes it where it is held.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { block, copyOf, find, run } from './rewrite';

const isLiteral = (e: B.Node): boolean =>
	e.type === 'StringLiteral' || e.type === 'NumericLiteral' || e.type === 'ThisExpression';

/** `this.lists[key]` as text, for what gives the same each time it is read; else null. */
function pathOf(node: B.Node): string | null {
	const e = plain(node);
	if (e.type === 'Identifier') return e.name;
	if (isLiteral(e)) return 'value' in e ? JSON.stringify(e.value) : 'this';
	if (e.type !== 'MemberExpression') return null;
	const on = pathOf(e.object);
	const key = e.property.type === 'PrivateName' ? `#${e.property.id.name}` : pathOf(e.property);
	return on === null || key === null ? null : e.computed ? `${on}[${key}]` : `${on}.${key}`;
}

/** What `P || (P = D)` and `P = P || D` read and store. */
interface Stored {
	readonly test: B.Expression;
	readonly store: B.AssignmentExpression;
	/** Whether only null and undefined count as nothing. */
	readonly isNullish: boolean;
}

function stored(node: B.Node): Stored | null {
	const e = plain(node);
	// `P ||= D`, `P ??= D`
	if (e.type === 'AssignmentExpression' && /^(?:\|\||\?\?)=$/.test(e.operator)) {
		if (pathOf(e.left) === null) return null;
		const store = { ...e, operator: '=' } as B.AssignmentExpression;
		return { test: copyOf(e.left) as B.Expression, store, isNullish: e.operator === '??=' };
	}
	const isStore = e.type === 'AssignmentExpression' && e.operator === '=';
	const either = isStore ? plain(e.right) : e;
	if (either.type !== 'LogicalExpression' || either.operator === '&&') return null;
	const right = plain(either.right);
	const store = isStore ? ({ ...e, right: either.right } as B.AssignmentExpression) : right;
	if (store.type !== 'AssignmentExpression' || store.operator !== '=') return null;
	const path = pathOf(either.left);
	if (path === null || path !== pathOf(store.left)) return null;
	return { test: either.left, store, isNullish: either.operator === '??' };
}

/** `if (!P) P = D;`, or `if (P == null) P = D;` */
function unless({ test, store, isNullish }: Stored, s: B.Statement): B.Statement {
	const not = isNullish
		? { type: 'BinaryExpression', operator: '==', left: test, right: { type: 'NullLiteral' } }
		: { type: 'UnaryExpression', operator: '!', prefix: true, argument: test };
	return {
		...{ type: 'IfStatement', test: not, consequent: block([run(store)]), alternate: null },
		loc: s.loc,
	} as unknown as B.IfStatement;
}

const makes = (e: B.Node): boolean => /^(?:Object|Array|New)Expression$/.test(plain(e).type);

/** The statements that one stands for, or null. */
function parts(s: B.Statement): B.Statement[] | null {
	// `const list = lists[key] || (lists[key] = []);`, and with `return`
	const [d] = s.type === 'VariableDeclaration' && s.declarations.length === 1 ? s.declarations : [];
	const given = d?.init ?? (s.type === 'ReturnStatement' ? s.argument : null);
	const named = given ? stored(given) : null;
	if (named && makes(named.store.right)) {
		if (d) d.init = copyOf(named.test);
		else (s as B.ReturnStatement).argument = copyOf(named.test);
		return [unless(named, s), s];
	}
	if (s.type !== 'ExpressionStatement') return null;
	const e = plain(s.expression);
	const whole = stored(e);
	// (`this.lists = this.lists || {}` is no second name for the object.)
	if (whole && makes(whole.store.right)) return [unless(whole, s)];
	// `cur = lists[key] ??= {};`
	const inner = e.type === 'AssignmentExpression' && e.operator === '=' ? stored(e.right) : null;
	if (inner && makes(inner.store.right) && pathOf((e as B.AssignmentExpression).left) !== null) {
		(e as B.AssignmentExpression).right = copyOf(inner.test);
		return [unless(inner, s), s];
	}
	if (e.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
	const found = stored(e.callee.object);
	if (!found) return null;
	e.callee.object = copyOf(found.test);
	return [unless(found, s), s];
}

export function storedDefaults(project: Project): void {
	for (const { program } of project.files)
		for (const n of find(program, (_): _ is B.Node => true)) {
			const at = n as unknown as Record<string, unknown>;
			for (const key of ['body', 'consequent', 'alternate']) {
				const own = at[key];
				if (Array.isArray(own) && n.type !== 'ClassBody')
					at[key] = own.flatMap((s: B.Statement) => parts(s) ?? [s]);
				else if (own && !Array.isArray(own)) {
					const made = parts(own as B.Statement);
					if (made) at[key] = block(made);
				}
			}
		}
}
