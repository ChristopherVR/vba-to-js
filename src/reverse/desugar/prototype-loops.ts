// Members that a loop over their names gives a class, as loggers and routers write them:
// `['get', 'post'].forEach((m) => { Router.prototype[m] = function (p) { ... }; });`. Each turn
// stands in the file by itself. A helper that copies members, `extend(Box.prototype, sized)`, is
// `Object.assign(Box.prototype, sized)`, which prototype-mixins.ts reads.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf, ofPrototype } from './constructor-bodies';
import { declared, type HandFile } from './files';
import { bodiesOf, type Body } from './prototype-mixins';
import { call, copyOf, find, id, isFunction, keyName, member, rewrite } from './rewrite';
import { arrayOf, settled } from './settled-values';
import { patternNames } from './steps/bindings';

/** What each name of a turn stands for. */
type Turn = ReadonlyMap<string, B.Expression>;

const isLiteral = (n: B.Node | null | undefined): boolean =>
	/^(?:String|Numeric|Boolean)Literal$/.test(n?.type ?? '');

/** A literal, or a number below zero. */
const isSimple = (n: B.Node | null | undefined): n is B.StringLiteral | B.UnaryExpression =>
	isLiteral(n) || (n?.type === 'UnaryExpression' && n.operator === '-' && isLiteral(n.argument));

const text = (value: string): B.Expression => ({ type: 'StringLiteral', value }) as B.StringLiteral;

/** The arrays and objects of the file that nothing gives another value, by name. */
function constants(program: Body): Map<string, B.Expression> {
	const out = new Map<string, B.Expression>();
	for (const s of program.body) {
		const d = declared(s);
		if (d.type !== 'VariableDeclaration') continue;
		for (const v of d.declarations) {
			const name = nameOf(v.id);
			if (name && v.init && /^(?:Array|Object)Expression$/.test(v.init.type)) out.set(name, v.init);
		}
	}
	const isAt = (n: B.Node, name: string): boolean =>
		nameOf(n) === name || (isMember(n) && nameOf(n.object) === name);
	const changes = find(program, (n): n is B.Node =>
		/^(?:Assignment|Update)Expression$/.test(n.type),
	);
	for (const n of changes) {
		const to = n.type === 'AssignmentExpression' ? n.left : (n as B.UpdateExpression).argument;
		for (const name of out.keys()) if (isAt(to, name)) out.delete(name);
	}
	for (const c of find(program, (n): n is B.CallExpression => n.type === 'CallExpression')) {
		const on = isMember(c.callee) ? nameOf(c.callee.object) : null;
		const how = isMember(c.callee) ? memberName(c.callee) : null;
		if (on && /^(?:push|unshift|splice|pop|shift|sort|reverse|fill)$/.test(how ?? ''))
			out.delete(on);
	}
	return out;
}

/** The items of a list whose every item the file says: each a value, or a pair of them. */
function itemsOf(e: B.Node, known: ReadonlyMap<string, B.Expression>): B.Expression[][] | null {
	const at = known.get(nameOf(e) ?? '') ?? plain(e);
	if (at.type === 'ArrayExpression') {
		const items = at.elements.map((x) => {
			if (isSimple(x)) return [x];
			const pair = x?.type === 'ArrayExpression' ? x.elements : [];
			return pair.length && pair.every(isSimple) ? (pair as B.Expression[]) : null;
		});
		return items.every((x) => !!x) ? items : null;
	}
	if (at.type !== 'CallExpression' || !isMember(at.callee)) return null;
	const how = memberName(at.callee);
	const [first] = at.arguments;
	if (nameOf(at.callee.object) !== 'Object' || !first) return null;
	const of = known.get(nameOf(first) ?? '') ?? first;
	if (of.type !== 'ObjectExpression' || (how !== 'keys' && how !== 'entries')) return null;
	const items = of.properties.map((p) => {
		const name = p.type === 'ObjectProperty' && !p.computed ? keyName(p) : null;
		if (p.type !== 'ObjectProperty' || name === null) return null;
		if (how === 'keys') return [text(name)];
		return isSimple(p.value) ? [text(name), p.value] : null;
	});
	return items.every((x) => !!x) ? items : null;
}

/** The names of a turn with what they stand for; null when the pattern takes something else. */
function turnOf(
	target: B.Node | undefined,
	item: readonly B.Expression[],
	i: number,
	count?: B.Node,
) {
	const out = new Map<string, B.Expression>();
	const give = (p: B.Node | null | undefined, v: B.Expression | undefined): boolean => {
		const name = nameOf(p);
		if (name && v) out.set(name, v);
		return !!name && !!v;
	};
	const isGiven =
		target?.type === 'ArrayPattern'
			? target.elements.every((p, k) => give(p, item[k]))
			: give(target, item.length === 1 ? item[0] : arrayOf(item));
	const index = { type: 'NumericLiteral', value: i } as B.NumericLiteral;
	return isGiven && (!count || give(count, index)) ? out : null;
}

interface Loop {
	readonly list: B.Node;
	readonly target: B.Node | undefined;
	readonly count: B.Node | undefined;
	readonly body: readonly B.Statement[];
}

function loopOf(s: B.Statement): Loop | null {
	const inner = (b: B.Node): readonly B.Statement[] =>
		b.type === 'BlockStatement' ? b.body : [b as B.Statement];
	if (s.type === 'ForOfStatement' && s.left.type === 'VariableDeclaration' && !s.await)
		return {
			...{ list: s.right, target: s.left.declarations[0]?.id, count: undefined },
			body: inner(s.body),
		};
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'CallExpression' || !isMember(e.callee)) return null;
	const [f, more] = e.arguments;
	if (memberName(e.callee) !== 'forEach' || more || !f || !isFunction(f)) return null;
	const [target, count, other] = f.params;
	if (other || f.async || f.generator) return null;
	const body =
		f.body.type === 'BlockStatement'
			? f.body.body
			: [{ type: 'ExpressionStatement', expression: f.body, loc: f.loc } as B.ExpressionStatement];
	return { list: e.callee.object, target, count, body };
}

/** `Router.prototype[m] = ...` and `Log[level] = ...` of a class of the file. */
function isGift(s: B.Statement, classes: ReadonlySet<string>): boolean {
	const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
	if (e?.type !== 'AssignmentExpression' || e.operator !== '=') return false;
	if (!isMember(e.left) || !e.left.computed) return false;
	const of = ofPrototype(e.left.object) ?? nameOf(e.left.object);
	return !!of && classes.has(of);
}

/** A statement with the names of a turn as what they stand for. */
function given<T extends B.Node>(s: T, turn: Turn): T {
	const made = copyOf(s);
	rewrite(made, (n, parent, key) => {
		if (n.type === 'ObjectProperty' && n.shorthand && turn.has(nameOf(n.value) ?? ''))
			n.shorthand = false;
		if (n.type !== 'Identifier' || !turn.has(n.name)) return undefined;
		const isName =
			(parent?.type === 'MemberExpression' && key === 'property' && !parent.computed) ||
			(key === 'key' && !!parent && !(parent as B.ObjectProperty).computed);
		return isName ? undefined : copyOf(turn.get(n.name) as B.Expression);
	});
	return made;
}

const isList = (e: B.Node): e is B.ArrayExpression =>
	e.type === 'ArrayExpression' && e.elements.every(isSimple);

/** `const p = d.split(':'), sign = signs[p[0]];` of a loop: what they are in this turn. */
function locals(
	s: B.VariableDeclaration,
	turn: Map<string, B.Expression>,
	known: ReadonlyMap<string, B.Expression>,
): boolean {
	return s.declarations.every((v) => {
		const name = nameOf(v.id);
		if (!name || !v.init) return false;
		const e = settled(given(v.init, turn), known);
		if (!isSimple(e) && !isList(e)) return false;
		turn.set(name, e);
		return true;
	});
}

/** A statement of the loop, for one turn of it; null when the name of its member isn't known. */
function turned(
	s: B.Statement,
	turn: Turn,
	known: ReadonlyMap<string, B.Expression>,
): B.Statement | null {
	const made = given(s, turn);
	rewrite(made, (n) => {
		const e = isMember(n) ? settled(n, known) : n;
		return e === n ? undefined : e;
	});
	const { left } = plain((made as B.ExpressionStatement).expression) as B.AssignmentExpression;
	const at = left as B.MemberExpression;
	at.property = settled(at.property as B.Expression, known);
	if (!isSimple(at.property)) return null;
	if (at.property.type === 'StringLiteral' && /^[A-Za-z_$][\w$]*$/.test(at.property.value)) {
		at.property = id(at.property.value);
		at.computed = false;
	}
	return Object.assign(made, { loc: s.loc ?? null });
}

/** The statements that a loop stands for; null when it has to stay a loop. */
function turnsOf(loop: Loop, known: ReadonlyMap<string, B.Expression>): B.Statement[] | null {
	const out: B.Statement[] = [];
	for (const [i, item] of (itemsOf(loop.list, known) ?? [null]).entries()) {
		const turn = item && turnOf(loop.target, item, i, loop.count);
		if (!turn) return null;
		for (const s of loop.body) {
			if (s.type === 'VariableDeclaration') {
				if (!locals(s, turn, known)) return null;
				continue;
			}
			const made = turned(s, turn, known);
			if (!made) return null;
			out.push(made);
		}
	}
	return out;
}

/** Writes each turn of a loop that gives classes their members. */
function methodLoops(program: Body): void {
	const classes = new Set(
		program.body.flatMap((s) => {
			const d = declared(s);
			if (d.type === 'ClassDeclaration' || d.type === 'FunctionDeclaration')
				return d.id?.name ?? [];
			if (d.type !== 'VariableDeclaration') return [];
			return d.declarations.flatMap((v) =>
				v.init && /^(?:Function|Class)Expression$/.test(v.init.type) ? (nameOf(v.id) ?? []) : [],
			);
		}),
	);
	let known: Map<string, B.Expression> | null = null;
	program.body = program.body.flatMap((s) => {
		const loop = loopOf(s);
		if (!loop?.body.length) return [s];
		const steps = loop.body.filter((x) => x.type !== 'VariableDeclaration');
		if (!steps.length || !steps.every((x) => isGift(x, classes))) return [s];
		known ??= constants(program);
		const own = loop.body.flatMap((x) =>
			x.type === 'VariableDeclaration' ? x.declarations.map((v) => v.id) : [],
		);
		const all = [loop.target, loop.count, ...own].flatMap((p) =>
			patternNames(p).map((n) => n.name),
		);
		// (A function inside that has the name for something else.)
		const isTaken = steps.some((x) =>
			find(x, (n): n is B.Node => isFunction(n) || n.type === 'VariableDeclarator').some((n) =>
				(isFunction(n) ? n.params : [(n as B.VariableDeclarator).id]).some((p) =>
					patternNames(p).some((own) => all.includes(own.name)),
				),
			),
		);
		return (!isTaken && turnsOf(loop, known)) || [s];
	});
}

/** Whether a function takes any number of objects after its first parameter. */
function takesMore(f: B.Function): boolean {
	const [, rest] = f.params;
	if (rest) return rest.type === 'RestElement';
	return find(f.body, (n): n is B.Identifier => nameOf(n) === 'arguments').length > 0;
}

/** Whether a function copies the members of its other arguments into its first. */
function isCopier(f: B.Node | null | undefined): boolean {
	if (!f || !isFunction(f) || !f.params.length || f.params.length > 2) return false;
	const [to, second] = f.params.map(nameOf);
	const isOpen = takesMore(f);
	const stores = find(
		f.body,
		(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression',
	).filter((n) => !isOpen || nameOf(n.left) === null || nameOf(n.left) === to);
	const [only, more] = stores;
	if (!to || (!second && !isOpen) || !only || more || only.operator !== '=') return false;
	const [left, right] = [only.left, plain(only.right)];
	if (!isMember(left) || !isMember(right) || !left.computed || !right.computed) return false;
	// (`from` is a name inside, or `arguments[i]`.)
	const from = nameOf(right.object);
	const isFrom = isOpen
		? from !== to && (from !== null || (isMember(right.object) && right.object.computed))
		: from === second;
	const isIt = nameOf(left.object) === to && isFrom;
	const calls = find(f.body, (n): n is B.CallExpression => n.type === 'CallExpression');
	return (
		isIt &&
		nameOf(left.property) !== null &&
		nameOf(left.property) === nameOf(right.property) &&
		calls.every(
			(c) =>
				isMember(c.callee) &&
				/^(?:keys|getOwnPropertyNames|forEach|hasOwnProperty|hasOwn|call|slice)$/.test(
					memberName(c.callee) ?? '',
				),
		)
	);
}

/** `extend(Box.prototype, { ... })` as `Object.assign(Box.prototype, { ... })`. */
function copiers(program: B.Program): void {
	const names = new Map<string, boolean>();
	const add = (name: string | null | undefined, f: B.Node | null | undefined): void => {
		if (name && f && isFunction(f)) names.set(name, isCopier(f) && names.get(name) !== false);
	};
	for (const n of find(program, (x): x is B.Node => /^(?:Function|Variable)Decl/.test(x.type)))
		if (n.type === 'FunctionDeclaration') add(n.id?.name, n);
		else if (n.type === 'VariableDeclarator') add(nameOf(n.id), n.init);
	if (![...names.values()].includes(true)) return;
	for (const s of find(
		program,
		(n): n is B.ExpressionStatement => n.type === 'ExpressionStatement',
	)) {
		const e = plain(s.expression);
		if (e.type !== 'CallExpression' || !names.get(nameOf(e.callee) ?? '')) continue;
		const [to] = e.arguments;
		if (ofPrototype(to)) e.callee = call(member(id('Object'), 'assign')).callee;
	}
}

export function prototypeLoops({ program }: HandFile): void {
	for (const body of bodiesOf(program)) methodLoops(body);
	copiers(program);
}
