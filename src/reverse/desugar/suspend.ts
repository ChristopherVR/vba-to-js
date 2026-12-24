// An async function that is started and not waited for at once: JavaScript goes on with its caller at
// the first `await`, which no VBA procedure can do. Its body is written in parts instead. Each
// `await` ends one with `PromiseContinue(p, awaited, rest)`, where `rest` is a closure with the
// statements that follow, so every part runs when JavaScript would run it:
//
//   const a = await load(1);          return PromiseContinue(p, load(1), (a) => {
//   console.log(a);                       console.log(a);
//                                     });
//
// A loop becomes a closure that calls itself, and a `try` gives each part a handler. What has no
// such form (a label, a `switch`, a `finally` around an `await`) throws `NotDivided`.
import type * as B from '@babel/types';
import type { NameAllocator } from '../names-alloc';
import {
	block,
	call,
	find,
	giveBack,
	id,
	isFunction,
	member,
	rewrite,
	run,
	store,
	variable,
} from './rewrite';
import { arrow, support } from './support-call';

export class NotDivided extends Error {}

type Statements = readonly B.Statement[];

/** What the statements being divided are in. */
interface Place {
	/** What runs once they end: the rest of what is around them. */
	readonly after: () => B.Statement[];
	/** What `break` and `continue` of the loop around them do. */
	readonly loop?: { readonly leave: () => B.Statement[]; readonly next: () => B.Statement[] };
	/** The `try` around them: the function its handler became, and what follows the `try`. */
	readonly guard?: { readonly caught: string; readonly after: () => B.Statement[] };
}

/** The awaits of a node that belong to the function it is in. */
export function ownAwaits(node: B.Node | null | undefined): B.AwaitExpression[] {
	if (!node) return [];
	return find(
		{ type: 'File', node } as unknown as B.Node,
		(n): n is B.AwaitExpression => n.type === 'AwaitExpression',
		(n) => !isFunction(n) && n.type !== 'ClassBody',
	);
}

const waits = (n: B.Node | null | undefined): boolean =>
	ownAwaits(n).length > 0 ||
	(!!n &&
		find(
			{ type: 'File', node: n } as unknown as B.Node,
			(f): f is B.ForOfStatement => f.type === 'ForOfStatement' && f.await,
			(f) => !isFunction(f),
		).length > 0);

export class Divider {
	/** The promise of the function. */
	readonly promise: string;

	constructor(private readonly names: NameAllocator) {
		this.promise = names.fresh('promise');
	}

	/** The body of the function, given its promise. */
	divide(body: Statements): B.ArrowFunctionExpression {
		return arrow([id(this.promise)], block(this.list(body, { after: () => [] })));
	}

	private list(statements: Statements, at: Place): B.Statement[] {
		const i = statements.findIndex((s) => waits(s));
		if (i < 0) {
			const out = statements.map((s) => this.jumps(s, at));
			const last = out.at(-1)?.type;
			return last === 'ReturnStatement' || last === 'ThrowStatement'
				? out
				: [...out, ...at.after()];
		}
		const before = statements.slice(0, i).map((s) => this.jumps(s, at));
		return [...before, ...this.waiting(statements[i] as B.Statement, statements.slice(i + 1), at)];
	}

	/** `return PromiseContinue(p, awaited, (value) => { ... })`. */
	private goOn(awaited: B.Expression, value: B.Node | null, rest: B.Statement[], at: Place): B.Statement[] {
		const params = value ? [value] : [];
		const { guard } = at;
		if (!guard)
			return [
				giveBack(support('PromiseContinue', [id(this.promise), awaited, arrow(params, block(rest))])),
			];
		const f = arrow(params, block([this.guarded(rest, guard.caught), ...guard.after()]));
		return [
			giveBack(support('PromiseContinue', [id(this.promise), awaited, f, id(guard.caught)])),
		];
	}

	/** `try { ... } catch (e) { return caught(e); }`. */
	private guarded(body: B.Statement[], caught: string): B.TryStatement {
		const error = this.names.fresh('reason');
		return {
			type: 'TryStatement',
			block: block(body),
			handler: {
				type: 'CatchClause',
				param: id(error),
				body: block([giveBack(call(id(caught), [id(error)]))]),
			},
			finalizer: null,
		} as unknown as B.TryStatement;
	}

	/** A closure for statements two ways lead to, and the call that goes to it. */
	private joined(base: string, at: Place, make: () => B.Statement[]): [B.Statement[], () => B.Statement[]] {
		if (at.guard) throw new NotDivided();
		const name = this.names.fresh(base);
		return [
			[variable('const', name, arrow([], block(make())))],
			() => [giveBack(call(id(name)))],
		];
	}

	private waiting(s: B.Statement, rest: Statements, at: Place): B.Statement[] {
		switch (s.type) {
			case 'VariableDeclaration':
				return this.declaration(s, rest, at);
			case 'ExpressionStatement': {
				const e = s.expression;
				if (e.type === 'AwaitExpression' && !waits(e.argument))
					return this.goOn(e.argument, null, this.list(rest, at), at);
				if (e.type === 'AssignmentExpression' && e.operator !== '=' && waits(e.right))
					return this.list([this.expanded(e), ...rest], at);
				return this.lifted(e, (expression) => ({ ...s, expression }) as B.Statement, rest, at);
			}
			case 'ReturnStatement':
				return this.lifted(
					s.argument as B.Expression,
					(argument) => ({ ...s, argument }) as B.Statement,
					[],
					at,
				);
			case 'ThrowStatement':
				return this.lifted(s.argument, (argument) => ({ ...s, argument }), [], at);
			case 'IfStatement': {
				if (waits(s.test)) return this.lifted(s.test, (test) => ({ ...s, test }), rest, at);
				const [made, next] = rest.length
					? this.joined('goOn', at, () => this.list(rest, at))
					: [[], at.after];
				const branch = (b: B.Statement | null | undefined): B.BlockStatement =>
					block(this.list(b ? [b] : [], { ...at, after: next }));
				return [
					...made,
					{ ...s, consequent: branch(s.consequent), alternate: branch(s.alternate) },
				];
			}
			case 'BlockStatement': {
				const own = declaredIn(s.body);
				if (rest.some((r) => mentionsAny(r, own))) throw new NotDivided();
				return this.list([...s.body, ...rest], at);
			}
			case 'TryStatement':
				return this.attempt(s, rest, at);
			case 'WhileStatement':
			case 'DoWhileStatement':
			case 'ForStatement':
			case 'ForOfStatement':
				return this.loop(s, rest, at);
			default:
				throw new NotDivided();
		}
	}

	private declaration(s: B.VariableDeclaration, rest: Statements, at: Place): B.Statement[] {
		if (s.declarations.length > 1)
			return this.list(
				[...s.declarations.map((d) => ({ ...s, declarations: [d] })), ...rest],
				at,
			);
		const d = s.declarations[0] as B.VariableDeclarator;
		const { init } = d;
		if (init?.type === 'AwaitExpression' && !waits(init.argument) && d.id.type === 'Identifier')
			return this.goOn(init.argument, d.id, this.list(rest, at), at);
		return this.lifted(
			init as B.Expression,
			(value) => ({ ...s, declarations: [{ ...d, init: value }] }) as B.Statement,
			rest,
			at,
		);
	}

	/** `x += await f()` as `x = x + await f()`, which reads x first. */
	private expanded(e: B.AssignmentExpression): B.Statement {
		const operator = e.operator.slice(0, -1);
		if (e.left.type !== 'Identifier' || !/^(?:[-+*/%]|\*\*)$/.test(operator)) throw new NotDivided();
		const right = { type: 'BinaryExpression', operator, left: id(e.left.name), right: e.right };
		return run(store(e.left, right as B.Expression));
	}

	/** A statement whose expression awaits: what runs before the first await, then the statement. */
	private lifted(
		e: B.Expression,
		make: (e: B.Expression) => B.Statement,
		rest: Statements,
		at: Place,
	): B.Statement[] {
		const before: B.Statement[] = [];
		const value = this.names.fresh('awaited');
		const found: { awaited?: B.Expression } = {};
		const left = this.takeFirst(e, before, value, found);
		if (!found.awaited) throw new NotDivided();
		return [
			...before,
			...this.goOn(found.awaited, id(value), this.list([make(left), ...rest], at), at),
		];
	}

	/** `e` with its first await replaced by `value`; what JavaScript evaluates before it is kept. */
	private takeFirst(
		e: B.Expression,
		before: B.Statement[],
		value: string,
		found: { awaited?: B.Expression },
	): B.Expression {
		const into = (inner: B.Expression) => this.takeFirst(inner, before, value, found);
		if (!waits(e)) return e;
		if (e.type === 'AwaitExpression') {
			if (waits(e.argument)) return { ...e, argument: into(e.argument) };
			found.awaited = e.argument;
			return id(value);
		}
		const slots = operands(e);
		if (!slots) throw new NotDivided();
		const out = { ...e } as unknown as Record<string, unknown>;
		for (const [key, index] of slots) {
			const holder = index === null ? out : (out[key] as unknown[]);
			const at = index ?? key;
			const operand = (holder as Record<string | number, unknown>)[at] as B.Expression;
			if (!operand) continue;
			const next = waits(operand) ? into(operand) : this.kept(operand, before, key);
			if (index === null) out[key] = next;
			else out[key] = (out[key] as unknown[]).map((x, i) => (i === index ? next : x));
			if (found.awaited) break;
		}
		return out as unknown as B.Expression;
	}

	/** An operand evaluated before an await: itself when nothing can change it, else a constant. */
	private kept(e: B.Expression, before: B.Statement[], key: string): B.Expression {
		if (/Literal$/.test(e.type) && e.type !== 'TemplateLiteral') return e;
		if (isFunction(e) || e.type === 'ThisExpression') return e;
		if (key === 'callee') {
			if (e.type === 'Identifier') return e;
			if (e.type === 'MemberExpression' && !e.computed && /^(?:Identifier|ThisExpression)$/.test(e.object.type))
				return e;
			throw new NotDivided();
		}
		const name = this.names.fresh('kept');
		before.push(variable('const', name, e));
		return id(name);
	}

	private attempt(s: B.TryStatement, rest: Statements, at: Place): B.Statement[] {
		if (s.finalizer || !s.handler || at.guard) throw new NotDivided();
		const param = s.handler.param;
		if (param && param.type !== 'Identifier') throw new NotDivided();
		const [made, next] = rest.length
			? this.joined('goOn', at, () => this.list(rest, at))
			: [[], at.after];
		const outer: Place = { ...at, after: next };
		const caught = this.names.fresh('caught');
		const reason = param ?? id(this.names.fresh('reason'));
		const handler = arrow([typedError(reason)], block(this.list(s.handler.body.body, outer)));
		// A jump out of the loop around would run inside the try.
		const inside: Place = { after: () => [], guard: { caught, after: next } };
		if (at.loop && s.block.body.some((b) => jumpsOut(b))) throw new NotDivided();
		return [
			...made,
			variable('const', caught, handler),
			this.guarded(this.list(s.block.body, inside), caught),
			...next(),
		];
	}

	private loop(
		s: B.WhileStatement | B.DoWhileStatement | B.ForStatement | B.ForOfStatement,
		rest: Statements,
		at: Place,
	): B.Statement[] {
		if (at.guard) throw new NotDivided();
		const before: B.Statement[] = [];
		const [made, leave] = this.joined('afterLoop', at, () => this.list(rest, at));
		const turn = this.names.fresh('turn');
		const go = (): B.Statement[] => [giveBack(call(id(turn)))];
		let body: Statements = [s.body];
		let test: B.Expression | null = null;
		let update: B.Expression | null = null;
		if (s.type === 'ForOfStatement') {
			if (s.left.type !== 'VariableDeclaration') throw new NotDivided();
			const items = this.names.fresh('items');
			const index = this.names.fresh('index');
			before.push(
				variable('const', items, {
					type: 'ArrayExpression',
					elements: [{ type: 'SpreadElement', argument: s.right }],
				} as unknown as B.ArrayExpression),
				variable('let', index, { type: 'NumericLiteral', value: 0 } as B.NumericLiteral),
			);
			const item = {
				...member(id(items), ''),
				property: id(index),
				computed: true,
			} as B.Expression;
			const init = s.await ? ({ type: 'AwaitExpression', argument: item } as B.Expression) : item;
			const [d] = s.left.declarations;
			const each = { ...s.left, declarations: [{ ...d, init }] } as B.VariableDeclaration;
			test = binary('<', id(index), member(id(items), 'length'));
			// The place moves on before the body, so `continue` needs nothing more.
			body = [each, run(store(id(index), binary('+', id(index), one()))), ...body];
		} else {
			test = s.test ?? null;
			if (s.type === 'ForStatement') {
				if (s.init)
					before.push(s.init.type === 'VariableDeclaration' ? s.init : run(s.init));
				update = s.update ?? null;
				// A closure keeps the counter of its own turn, which this one variable cannot give.
				const counters = new Set(declaredIn(before));
				if (find(s.body, isFunction).some((f) => mentionsAny(f, counters))) throw new NotDivided();
			}
		}
		if (before.some((b) => waits(b)) || waits(update)) throw new NotDivided();
		const [step, next] = update
			? this.joined('step', at, () => [run(update as B.Expression), ...go()])
			: [[], go];
		if (s.type === 'DoWhileStatement') {
			const [check, again] = this.joined('check', at, () =>
				this.list([choose(s.test, go(), leave())], { after: () => [] }),
			);
			const inner = this.list(body, { after: again, loop: { leave, next: again } });
			return [...made, ...check, variable('const', turn, arrow([], block(inner))), ...go()];
		}
		const turnBody = this.list(body, { after: next, loop: { leave, next } });
		let whole: B.Statement[];
		if (test && waits(test))
			whole = this.list([choose(test, turnBody, leave())], { after: () => [] });
		else whole = test ? [choose(test, turnBody, leave())] : turnBody;
		return [
			...before,
			...made,
			...step,
			variable('const', turn, arrow([], block(whole))),
			...go(),
		];
	}

	/** A statement without awaits, its jumps out of the loop around turned into calls. */
	private jumps(s: B.Statement, { loop }: Place): B.Statement {
		if (!loop) return s;
		const file = { type: 'File', body: [s] } as unknown as B.Node & { body: B.Statement[] };
		const change = (root: B.Node, breaks: boolean): void =>
			rewrite(root, (n) => {
				if (isFunction(n)) return false;
				if (/^(?:For|ForOf|ForIn|While|DoWhile)Statement$/.test(n.type)) return false;
				if (n.type === 'SwitchStatement' && breaks) {
					change(n, false);
					return false;
				}
				if (n.type === 'ContinueStatement') {
					if (n.label) throw new NotDivided();
					return block(loop.next());
				}
				if (n.type === 'BreakStatement' && (breaks || n.label)) {
					if (n.label) throw new NotDivided();
					return block(loop.leave());
				}
			});
		change(file, true);
		return file.body[0] as B.Statement;
	}
}

const one = (): B.Expression => ({ type: 'NumericLiteral', value: 1 }) as B.NumericLiteral;

const binary = (operator: string, left: B.Expression, right: B.Expression): B.Expression =>
	({ type: 'BinaryExpression', operator, left, right }) as B.BinaryExpression;

const choose = (test: B.Expression, yes: B.Statement[], no: B.Statement[]): B.IfStatement =>
	({
		type: 'IfStatement',
		test,
		consequent: block(yes),
		alternate: block(no),
	}) as unknown as B.IfStatement;

/** The parameter of a handler: what a promise is rejected with. */
export function typedError(param: B.Identifier): B.Identifier {
	const type = { type: 'TSTypeReference', typeName: id(' Error') };
	return {
		...param,
		typeAnnotation: { type: 'TSTypeAnnotation', typeAnnotation: type },
	} as unknown as B.Identifier;
}

const jumpsOut = (s: B.Statement): boolean =>
	find(
		s,
		(n): n is B.Node => n.type === 'BreakStatement' || n.type === 'ContinueStatement',
		(n) => !isFunction(n) && !/^(?:For|ForOf|ForIn|While|DoWhile)Statement$/.test(n.type),
	).length > 0;

function declaredIn(statements: Statements): Set<string> {
	const out = new Set<string>();
	for (const s of statements) {
		if (s.type === 'VariableDeclaration')
			for (const d of s.declarations)
				for (const i of find(d.id, (n): n is B.Identifier => n.type === 'Identifier')) out.add(i.name);
		if (s.type === 'FunctionDeclaration' && s.id) out.add(s.id.name);
	}
	return out;
}

const mentionsAny = (n: B.Node, names: ReadonlySet<string>): boolean =>
	find(n, (i): i is B.Identifier => i.type === 'Identifier' && names.has(i.name)).length > 0;

/** Where an expression keeps its operands, in the order they are evaluated; null when some may not be. */
function operands(e: B.Expression): [string, number | null][] | null {
	const list = (key: string, items: readonly unknown[]): [string, number][] =>
		items.map((_, i) => [key, i]);
	switch (e.type) {
		case 'CallExpression':
		case 'NewExpression':
			if (e.arguments.some((a) => a.type === 'SpreadElement')) return null;
			// `x.f(await y)` with a receiver that awaits: the receiver is taken first.
			return [['callee', null], ...list('arguments', e.arguments)];
		case 'MemberExpression':
			return e.computed
				? [
						['object', null],
						['property', null],
					]
				: [['object', null]];
		case 'BinaryExpression':
			return [
				['left', null],
				['right', null],
			];
		case 'LogicalExpression':
			return waits(e.right) ? null : [['left', null]];
		case 'ConditionalExpression':
			return waits(e.consequent) || waits(e.alternate) ? null : [['test', null]];
		case 'UnaryExpression':
			return [['argument', null]];
		case 'TemplateLiteral':
			return list('expressions', e.expressions);
		case 'ArrayExpression':
			return e.elements.some((x) => x?.type === 'SpreadElement') ? null : list('elements', e.elements);
		case 'AssignmentExpression':
			return e.operator === '=' && simplePlace(e.left) ? [['right', null]] : null;
		case 'ParenthesizedExpression':
		case 'TSAsExpression':
		case 'TSNonNullExpression':
		case 'TSSatisfiesExpression':
			return [['expression', null]];
		default:
			return null;
	}
}

const simplePlace = (n: B.Node): boolean =>
	n.type === 'Identifier' ||
	(n.type === 'MemberExpression' &&
		!n.computed &&
		/^(?:Identifier|ThisExpression)$/.test(n.object.type));
