// A Date's methods, on values whose type is not known too, and its setters.
//
// `due.setDate(due.getDate() + 7)`: a VBA Date is a value, so a setter is a store of another one,
// `due = DateWith(due, "day", Day(due) + 7)`. That is the same only while no one else holds the
// object: the variable has to be made with `new Date(...)`, and must not be kept anywhere before the
// setter runs. A setter that is left alone is refused where it is written (substitutes/dates.ts).
import type * as B from '@babel/types';
import type { HandFile, Project } from './files';
import { membersOf } from './library-methods';
import { find, id, rewrite, store } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';
import { support, typeRef } from './support-call';

const FIELDS: Readonly<Record<string, string>> = {
	FullYear: 'year',
	Month: 'month',
	Date: 'day',
	Hours: 'hour',
	Minutes: 'minute',
	Seconds: 'second',
	Milliseconds: 'ms',
};

const text = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;

/** The field `setMonth` or `setUTCMonth` sets, `''` for `setTime`. */
function fieldOf(n: B.Node): string | null {
	if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return null;
	const { computed, property } = n.callee;
	if (computed || property.type !== 'Identifier' || !n.arguments.length) return null;
	if (property.name === 'setTime') return '';
	const name = /^set(?:UTC)?(\w+)$/.exec(property.name)?.[1];
	return name && Object.hasOwn(FIELDS, name) ? (FIELDS[name] as string) : null;
}

const isNewDate = (e: B.Node | null | undefined): boolean =>
	e?.type === 'NewExpression' && e.callee.type === 'Identifier' && e.callee.name === 'Date';

/** A call of a method that only a Date has, whatever is known of its object. */
export type DateCall = (B.CallExpression | B.OptionalCallExpression) & { ofDate?: true };

/** Methods that only a Date has. */
const METHOD =
	/^(?:get(?:UTC)?(?:FullYear|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds)|getTime|getTimezoneOffset|toISOString|toDateString)$/;

export function dateMethods(project: Project): void {
	const own = membersOf(project);
	for (const file of project.files) {
		setters(file);
		rewrite(file.program, (n) => {
			if (n.type !== 'CallExpression' && n.type !== 'OptionalCallExpression') return;
			const c = n.callee;
			if (c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') return;
			if (c.computed || c.property.type !== 'Identifier') return;
			if (METHOD.test(c.property.name) && !own.has(c.property.name))
				(n as DateCall).ofDate = true;
		});
	}
}

function setters({ program }: HandFile): void {
	const calls = find(program, (n): n is B.CallExpression => fieldOf(n) !== null);
	if (!calls.length) return;
	const bindings = new Bindings(program);
	const places = new Map<Binding, B.CallExpression[]>();
	for (const s of calls) {
		const b = bindings.of((s.callee as B.MemberExpression).object);
		if (b) places.set(b, [...(places.get(b) ?? []), s]);
	}
	const own = new Set<B.Node>();
	for (const [b, all] of places)
		if (isOwnDate(b) && !isKept(b, all, program)) for (const c of all) own.add(c);
	const declared = new Set([...places.keys()].map((b) => b.node));
	rewrite(program, (n) => {
		if (n.type === 'VariableDeclaration' && n.kind === 'const')
			if (n.declarations.some((d) => declared.has(d))) n.kind = 'let';
		if (!own.has(n)) return;
		const { callee, arguments: args } = n as B.CallExpression;
		const { name } = (callee as B.MemberExpression).object as B.Identifier;
		const field = fieldOf(n) as string;
		const made = field
			? support('DateWith', [id(name), text(field), ...args], typeRef('Date'))
			: ({ type: 'NewExpression', callee: id('Date'), arguments: args } as B.NewExpression);
		return store(id(name), made);
	});
}

/** Whether every value of a variable is a Date made for it. */
function isOwnDate(b: Binding): boolean {
	if (b.kind !== 'variable' || b.node.type !== 'VariableDeclarator') return false;
	if (b.node.id.type !== 'Identifier' || (b.node.init && !isNewDate(b.node.init))) return false;
	return b.uses.every(
		({ write, parent }) =>
			!write || (parent.type === 'AssignmentExpression' && isNewDate(parent.right)),
	);
}

/** Whether something keeps the object before a setter of it runs. */
function isKept(b: Binding, setters: readonly B.CallExpression[], program: B.Node): boolean {
	const kept = b.uses.filter(({ id: use, parent }) => keeps(parent, use));
	if (!kept.length) return false;
	const last = Math.max(...setters.map((s) => s.start ?? 0));
	if (kept.some(({ id: use }) => (use.start ?? 0) < last)) return true;
	const loops = find(program, (n): n is B.Node => /^(?:For|While|DoWhile)/.test(n.type));
	const within = (n: B.Node, loop: B.Node): boolean =>
		(n.start ?? 0) >= (loop.start ?? 0) && (n.end ?? 0) <= (loop.end ?? 0);
	return loops.some(
		(loop) =>
			!within(b.node, loop) &&
			setters.some((s) => within(s, loop)) &&
			kept.some((u) => within(u.id, loop)),
	);
}

function keeps(parent: B.Node, use: B.Node): boolean {
	switch (parent.type) {
		case 'ArrayExpression':
		case 'SpreadElement':
			return true;
		case 'ObjectProperty':
			return parent.value === use;
		case 'AssignmentExpression':
			return parent.right === use;
		case 'VariableDeclarator':
			return parent.init === use;
		case 'CallExpression':
			return (
				parent.callee !== use &&
				parent.callee.type === 'MemberExpression' &&
				parent.callee.property.type === 'Identifier' &&
				/^(?:push|unshift|set|add|splice|fill)$/.test(parent.callee.property.name)
			);
		default:
			return false;
	}
}
