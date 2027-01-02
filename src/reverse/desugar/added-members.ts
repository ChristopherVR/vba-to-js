// What plain JavaScript gives an object with methods after it is made: `api.late = 4` and
// `Object.assign(api, { late: 4 })`. VBA makes a class of the object, which has to declare the member;
// one that the object never gets is undefined.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { text } from './constant-folding';
import type { Project } from './files';
import { isMember, memberName } from './methods';
import { asMethod } from './object-members';
import { Receivers } from './receivers';
import { find, id, isFunction, keyName, member, rewrite, run, store } from './rewrite';
import { Bindings } from './steps/bindings';

/**
 * An object literal, with the names that it gets later; `stored`: all of those in the order of the
 * program, of which `beside` are given where the object is made.
 */
export type Grown = B.ObjectExpression & {
	added?: Set<string>;
	stored?: string[];
	beside?: number;
};

/** What every object has. */
const OF_OBJECTS =
	/^(?:constructor|hasOwnProperty|isPrototypeOf|prototype|toLocaleString|toString|valueOf|__proto__)$/;

const acts = (o: B.ObjectExpression): boolean =>
	o.properties.some((p) => p.type === 'ObjectMethod');

const has = (o: Grown, name: string): boolean =>
	!!o.added?.has(name) || o.properties.some((p) => keyName(p) === name);

/** Whether all names of an object are written out. */
const isWhole = (o: B.ObjectExpression): boolean =>
	o.properties.every((p) => p.type !== 'SpreadElement' && keyName(p) !== null);

/** Whether an object is made by a statement of a block. */
const isBeside = (body: readonly B.Statement[], o: B.Node | null): boolean =>
	!!o &&
	body.some((s) => s.type === 'VariableDeclaration' && s.declarations.some((d) => d.init === o));

const isBlock = (n: B.Node): n is B.BlockStatement => n.type === 'BlockStatement';

export function addedMembers(project: Project): void {
	for (const file of project.files) if (file.untyped) new AddedMembers(project, file.program).run();
}

class AddedMembers {
	private names: Bindings;
	private receivers: Receivers;
	/** Names that objects get of which nothing is known. */
	private readonly unsaid = new Set<string>();
	/** Functions that have the name of their key. */
	private readonly named = new Set<B.Node>();
	/** Objects that may get members whose names are not written out. */
	private readonly filled = new Set<B.Node>();

	constructor(
		private readonly project: Project,
		private readonly program: B.Program,
	) {
		this.names = new Bindings(program);
		this.receivers = new Receivers(project, true);
	}

	run(): void {
		const blocks = [this.program.body, ...find(this.program, isBlock).map((b) => b.body)];
		for (const body of blocks) this.assigns(body);
		this.names = new Bindings(this.program);
		this.receivers = new Receivers(this.project, true);
		this.order(blocks);
		for (const body of blocks) this.functions(body);
		for (const { program } of this.project.files) this.note(program);
		rewrite(this.program, (n, parent, key) => {
			if (isMember(n) && parent) {
				if (key === 'callee' && parent.type !== 'OptionalCallExpression') return undefined;
				if (key === 'object' && parent.type !== 'OptionalMemberExpression') return undefined;
				if (key === 'left' && /^(?:Assignment|For)/.test(parent.type)) return undefined;
				if (/^(?:Update|Unary)Expression$/.test(parent.type) && !isNot(parent)) return undefined;
				return this.isGone(n) ? id('undefined') : undefined;
			}
			const { asked, is } = askedOf(n);
			return asked && isMember(asked) && this.isGone(asked) ? is : undefined;
		});
	}

	/** The literal that a variable holds, which nothing gives another value. */
	private literal(e: B.Node): Grown | null {
		if (e.type !== 'Identifier') return null;
		const b = this.names.of(e);
		if (b?.kind !== 'variable' || b.node.type !== 'VariableDeclarator') return null;
		const o = b.node.id.type === 'Identifier' && b.node.init ? plain(b.node.init) : null;
		if (o?.type !== 'ObjectExpression' || b.uses.some((u) => u.write)) return null;
		return isWhole(o) ? o : null;
	}

	/** `Object.assign(api, { late: 4 });` as `api.late = 4;` */
	private assigns(body: B.Statement[]): void {
		for (let i = body.length - 1; i >= 0; i--) {
			const e = (body[i] as B.ExpressionStatement).expression as B.Node | undefined;
			if (body[i]?.type !== 'ExpressionStatement' || e?.type !== 'CallExpression') continue;
			const { callee: f } = e;
			if (!isMember(f) || memberName(f) !== 'assign') continue;
			if (f.object.type !== 'Identifier' || f.object.name !== 'Object') continue;
			const [to, ...from] = e.arguments;
			if (to?.type !== 'Identifier' || !from.length || !this.isOne(to)) continue;
			const parts = from.flatMap((o) => (o.type === 'ObjectExpression' && isWhole(o) ? o : []));
			if (parts.length !== from.length) continue;
			const all = parts.flatMap((o) => o.properties);
			// (What is given is worked out before any of it is stored.)
			const asks = all.some(
				(p) =>
					find(p, (n): n is B.Identifier => n.type === 'Identifier' && n.name === to.name).length,
			);
			if (asks || all.some((p) => p.type === 'ObjectMethod' && p.kind !== 'method')) continue;
			const isClass = !this.literal(to);
			if (isClass && all.some((p) => p.type === 'ObjectMethod' || isFunction(valueOf(p)))) continue;
			const given = all.map((p) => ({ name: keyName(p) as string, value: valueOf(p) }));
			for (const { value } of given) if (isFunction(value)) this.named.add(value);
			body.splice(i, 1, ...given.map((g) => run(store(member(id(to.name), g.name), g.value))));
		}
	}

	/** Whether a variable holds a literal, or an object of a class of the program. */
	private isOne(e: B.Identifier): boolean {
		if (this.literal(e)) return true;
		const of = this.receivers.of(e);
		const b = this.names.of(e);
		return !!of && of !== 'other' && /^Class/.test(of.type) && !b?.uses.some((u) => u.write);
	}

	/** `api.stop = function () { this.on = false; };` after `const api = { ... }` is a method of it. */
	private functions(body: B.Statement[]): void {
		for (let i = body.length - 1; i >= 0; i--) {
			const e = (body[i] as B.ExpressionStatement).expression as B.Node | undefined;
			if (body[i]?.type !== 'ExpressionStatement' || e?.type !== 'AssignmentExpression') continue;
			const { left: to, right: f, operator } = e;
			if (operator !== '=' || to.type !== 'MemberExpression' || !isFunction(f)) continue;
			const o = this.literal(to.object);
			const name = memberName(to);
			if (!o || name === null || has(o, name) || OF_OBJECTS.test(name)) continue;
			const { uses = [] } = this.names.of(to.object) ?? {};
			const stores = uses.filter(
				({ parent: p }) => isMember(p) && memberName(p) === name && this.stores.has(p),
			);
			if (!isBeside(body.slice(0, i), o) || stores.length !== 1) continue;
			const p = {
				...{ type: 'ObjectProperty', key: id(name), value: f, computed: false, shorthand: false },
				loc: e.loc,
			} as B.ObjectProperty;
			const method = asMethod(p);
			// (One that has no `this` stays a function of a table.)
			if (!method || (!acts(o) && !find(f, (n) => n.type === 'ThisExpression').length)) continue;
			const own = f.type === 'FunctionExpression' ? f.id?.name : undefined;
			const says = own ?? (this.named.has(f) ? name : '(anonymous)');
			o.properties.push(Object.assign(method, { given: says }));
			body.splice(i, 1);
		}
	}

	/** Takes down in which order the literals get what they had not: first where they are made. */
	private order(blocks: readonly B.Statement[][]): void {
		const note = (to: B.Node, isBeside: boolean): void => {
			const o = to.type === 'MemberExpression' ? this.literal(to.object) : null;
			const name = o && memberName(to as B.MemberExpression);
			if (!o || !name || has(o, name) || o.stored?.includes(name)) return;
			(o.stored ??= []).push(name);
			if (isBeside) o.beside = o.stored.length;
		};
		for (const body of blocks)
			for (const s of body) {
				const e = s.type === 'ExpressionStatement' ? s.expression : null;
				const to = e?.type === 'AssignmentExpression' ? e.left : null;
				if (to?.type === 'MemberExpression' && isBeside(body, this.literal(to.object)))
					note(to, true);
			}
		for (const to of this.stores) note(to, false);
	}

	private stored: Set<B.Node> | null = null;

	/** The members that the program stores into. */
	private get stores(): ReadonlySet<B.Node> {
		return (this.stored ??= new Set(
			find(this.program, (n): n is B.AssignmentExpression => n.type === 'AssignmentExpression').map(
				(n) => n.left as B.Node,
			),
		));
	}

	/** Takes down what objects get: an object with methods gets a field for it. */
	private note(program: B.Program): void {
		rewrite(program, (n) => {
			if (n.type === 'CallExpression' && isMember(n.callee)) {
				const [to] = n.arguments;
				if (to && /^(?:assign|define\w+)$/.test(memberName(n.callee) ?? '')) this.fill(to);
			}
			if (n.type !== 'AssignmentExpression' || n.left.type !== 'MemberExpression') return;
			const { object } = n.left;
			const name = memberName(n.left);
			if (name === null) return this.fill(object);
			const o = this.literal(object);
			if (o && acts(o)) {
				if (!has(o, name) && !OF_OBJECTS.test(name)) (o.added ??= new Set()).add(name);
			} else if (object.type === 'ThisExpression' || !this.receivers.of(object))
				this.unsaid.add(name);
		});
	}

	private fill(e: B.Node): void {
		const o = this.literal(e);
		if (o) this.filled.add(o);
	}

	/** Whether a member is one that an object with methods never gets. */
	private isGone(e: B.MemberExpression | B.OptionalMemberExpression): boolean {
		const o = this.literal(e.object);
		const name = memberName(e);
		if (!o || name === null || !acts(o) || has(o, name) || OF_OBJECTS.test(name)) return false;
		if (this.filled.has(o)) return false;
		if (!this.unsaid.has(name)) return true;
		(o.added ??= new Set()).add(name);
		return false;
	}
}

const isNot = (n: B.Node): boolean => n.type === 'UnaryExpression' && n.operator === '!';

/** What is asked whether it is there, and what the whole is where it is not. */
function askedOf(n: B.Node): { asked?: B.Node; is?: B.Expression } {
	if (n.type === 'OptionalMemberExpression' && n.optional)
		return { asked: n.object, is: id('undefined') };
	if (n.type === 'OptionalCallExpression' && n.optional)
		return { asked: n.callee, is: id('undefined') };
	if (n.type === 'UnaryExpression' && n.operator === 'typeof')
		return { asked: n.argument, is: text('undefined') };
	return {};
}

function valueOf(p: B.Node): B.Expression {
	if (p.type !== 'ObjectMethod') return (p as B.ObjectProperty).value as B.Expression;
	const { params, body, async, generator } = p;
	return { type: 'FunctionExpression', id: null, params, body, async, generator } as B.Expression;
}
