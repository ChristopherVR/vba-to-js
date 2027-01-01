// The calls of `Promise`, of a promise's methods and of the timers, as calls of the support module,
// and what each promise gives, as far as the types tell.
import type * as B from '@babel/types';
import { promised, returned, targetOf, unmark, waitedOf, type AsyncNames } from './async-names';
import type { HandFile, Project } from './files';
import { block, find, id, isFunction, member, rewrite, typed, variable } from './rewrite';
import {
	arrow,
	keyword,
	listOf,
	support,
	supportName,
	typeRef,
	type SupportCall,
} from './support-call';
import { typedError } from './suspend';

export const TIMERS: ReadonlySet<string> = new Set([
	...['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask'],
]);

const JOINS = new Set(['all', 'race', 'any', 'allSettled']);
const ANY = keyword('Any');

/** A node with the type its promise gives, for the passes over it that follow. */
type Promising = B.Node & { promises?: B.TSType | null };

const nothing = (): B.Expression => ({ type: 'NullLiteral' }) as B.NullLiteral;

export class PromiseCalls {
	/** The requests whose place in the order is settled. */
	private readonly requests = new WeakSet<B.Node>();
	/** What variables are declared as, by name. */
	private readonly variables = new Map<string, B.TSType>();

	constructor(
		private readonly project: Project,
		private readonly names: AsyncNames,
		/** The name of the form of a routine that gives a promise, when it has two. */
		private readonly started: (key: string) => string | null,
	) {
		for (const { program } of project.files)
			rewrite(program, (n) => {
				if (n.type === 'Identifier' && n.typeAnnotation?.type === 'TSTypeAnnotation')
					this.variables.set(n.name, n.typeAnnotation.typeAnnotation);
				if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && !n.id.typeAnnotation) {
					const gives = n.init && this.isPromise(n.init) ? this.gives(n.init) : null;
					if (gives) this.variables.set(n.id.name, promiseOf(gives));
				}
			});
	}

	/** Whether an expression is a promise, as far as the program tells. */
	isPromise(e: B.Node): boolean {
		if (supportName(e) === 'Fetch') return true;
		if ((e as Promising).promises !== undefined) return true;
		if (e.type === 'Identifier') return promised(this.variables.get(e.name)) !== null;
		if (e.type === 'NewExpression')
			return e.callee.type === 'Identifier' && e.callee.name === 'Promise';
		if (e.type === 'ConditionalExpression')
			return this.isPromise(e.consequent) || this.isPromise(e.alternate);
		if (e.type !== 'CallExpression') return false;
		const target = targetOf(e);
		const routine = target ? this.names.routines.get(target) : undefined;
		if (routine) return routine.async || promised(returned(routine.nodes[0] as B.Node)) !== null;
		const { callee } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return false;
		if (callee.object.type === 'Identifier' && callee.object.name === 'Promise') return true;
		return /^(?:then|catch|finally)$/.test((callee.property as B.Identifier).name);
	}

	/** What a promise gives, when it can be told. */
	gives(e: B.Node): B.TSType | null {
		const known = (e as Promising).promises;
		if (known !== undefined) return known;
		if (e.type === 'Identifier') return promised(this.variables.get(e.name));
		if (supportName(e) === 'Fetch') return (e as SupportCall).gives ?? null;
		if (e.type === 'NewExpression') return e.typeParameters?.params[0] as B.TSType | null;
		if (e.type !== 'CallExpression') return null;
		const target = targetOf(e);
		if (target) return this.names.routines.get(target)?.gives ?? null;
		const { callee, arguments: args } = e;
		if (callee.type !== 'MemberExpression' || callee.computed) return null;
		const { name } = callee.property as B.Identifier;
		if (callee.object.type === 'Identifier' && callee.object.name === 'Promise') {
			const each = args[0] ? this.eachGives(args[0]) : null;
			if (name === 'all') return listOf(each ?? keyword('Any'));
			if (name === 'allSettled') return listOf(settled());
			return name === 'resolve' ? literalType(args[0]) : each;
		}
		if (name === 'then') {
			const [f] = args;
			if (!f || !isFunction(f)) return null;
			return this.functionGives(f) ?? bodyText(f, this.gives(callee.object));
		}
		return name === 'finally' ? this.gives(callee.object) : null;
	}

	private functionGives(f: B.Function): B.TSType | null {
		const type = returned(f);
		if (type) return promised(type) ?? type;
		const body = (f as B.ArrowFunctionExpression).body;
		return body.type === 'BlockStatement' ? null : literalType(body);
	}

	/** What every promise of an array gives. */
	private eachGives(list: B.Node): B.TSType | null {
		if (list.type === 'ArrayExpression') {
			const all = list.elements.map((x) => (x && this.isPromise(x) ? this.gives(x) : null));
			const [first] = all;
			return first && /Keyword$/.test(first.type) && all.every((t) => t?.type === first.type)
				? first
				: null;
		}
		if (list.type === 'Identifier') {
			const t = this.variables.get(list.name);
			return t?.type === 'TSArrayType' ? promised(t.elementType) : null;
		}
		if (list.type !== 'CallExpression' || list.callee.type !== 'MemberExpression') return null;
		const [f] = list.arguments;
		if ((list.callee.property as B.Identifier).name !== 'map' || !f) return null;
		if (isFunction(f)) {
			const own = this.functionGives(f);
			if (own) return own;
			const { body } = f as B.ArrowFunctionExpression;
			return body.type !== 'BlockStatement' && this.isPromise(body) ? this.gives(body) : null;
		}
		return null;
	}

	/** What takes the place of a node, or nothing. */
	visit(file: HandFile, n: B.Node): B.Node | void {
		if (n.type === 'AwaitExpression') return this.awaited(file, n);
		if (n.type === 'ExpressionStatement') return this.statement(n);
		if (n.type === 'NewExpression') {
			if (n.callee.type === 'Identifier' && n.callee.name === 'Promise')
				return this.create(file, n);
			return;
		}
		if (n.type === 'ForOfStatement' && n.await) return this.each(file, n);
		if (n.type !== 'CallExpression') return;
		if (supportName(n) === 'Fetch') {
			if (this.requests.has(n)) return;
			// One that is not awaited at once: what fails is what the promise is rejected with.
			this.requests.add(n);
			const run = arrow([id(this.project.names.fresh('promise'))], n);
			return keep(support('PromiseStart', [run]), typeRef(' Response'));
		}
		const target = targetOf(n);
		if (target && this.names.routines.get(target)?.async) {
			unmark(n);
			const name = this.started(target);
			const gives = this.names.routines.get(target)?.gives ?? null;
			if (name !== null)
				n.callee =
					n.callee.type === 'MemberExpression'
						? member(n.callee.object as B.Expression, name)
						: id(name);
			(n as Promising).promises = gives;
			return;
		}
		const { callee, arguments: args } = n;
		if (callee.type === 'Identifier') return this.timer(n, callee.name, args);
		if (callee.type !== 'MemberExpression' || callee.computed) return;
		const { name } = callee.property as B.Identifier;
		const { object } = callee;
		if (object.type === 'Identifier' && object.name === 'Promise') {
			const gives = this.gives(n);
			if (JOINS.has(name) && args[0])
				return keep(support('PromiseJoin', [args[0], text(name)]), gives);
			if (name === 'resolve') return keep(support('PromiseOf', args), gives);
			if (name === 'reject') return keep(support('PromiseRejected', args), null);
			return;
		}
		if (target) return;
		if (name === 'then' && args.length) {
			const gives = this.gives(n);
			const given = this.isPromise(object) ? this.gives(object) : null;
			const [f, g] = args as B.Expression[];
			const made = [object, takes(f as B.Expression, given), ...(g ? [catches(g)] : [])];
			return keep(support('PromiseThen', made), gives);
		}
		if (name === 'catch' && args.length === 1)
			return keep(
				support('PromiseThen', [object, nothing(), catches(args[0] as B.Expression)]),
				null,
			);
		if (name === 'finally' && args.length === 1)
			return keep(support('PromiseLast', [object, args[0] as B.Expression]), this.gives(object));
	}

	/** `await f();`: the call, then what waited before it goes on. */
	private statement(s: B.ExpressionStatement): B.Node | void {
		const e = s.expression;
		if (e.type !== 'AwaitExpression' || e.argument.type !== 'CallExpression') return;
		const call = e.argument;
		if (this.isPromise(call) || !waitedOf(call)) return;
		s.expression = {
			type: 'SequenceExpression',
			expressions: [call, support('PromiseAwait')],
		} as unknown as B.SequenceExpression;
	}

	private awaited(file: HandFile, e: B.AwaitExpression): B.Node {
		void file;
		if (supportName(e.argument) === 'Fetch') this.requests.add(e.argument);
		const gives = this.isPromise(e.argument) ? this.gives(e.argument) : this.ownResult(e.argument);
		return support('PromiseAwait', [e.argument], gives);
	}

	private ownResult(e: B.Expression): B.TSType | null {
		const key = waitedOf(e);
		return key === undefined ? null : (this.names.routines.get(key)?.gives ?? null);
	}

	/** `for await (const x of xs)`: each item awaited before its turn. */
	private each(file: HandFile, n: B.ForOfStatement): B.Node {
		if (n.left.type !== 'VariableDeclaration') return n;
		this.project.note(file, n, 'for await is a loop that awaits each item before its turn');
		const item = this.project.names.fresh('item');
		const [d] = n.left.declarations;
		const init = { type: 'AwaitExpression', argument: id(item) } as B.AwaitExpression;
		const own = { ...n.left, declarations: [{ ...d, init }] } as B.VariableDeclaration;
		const body = n.body.type === 'BlockStatement' ? n.body.body : [n.body];
		return {
			...n,
			await: false,
			left: variable('const', item, null),
			body: { ...block([own, ...body]), loc: n.body.loc ?? null },
		};
	}

	/** Text given where a function is wanted, which TypeScript would run as code. */
	private isText(e: B.Expression): boolean {
		if (e.type === 'StringLiteral' || e.type === 'TemplateLiteral') return true;
		if (e.type === 'BinaryExpression') return true;
		return e.type === 'Identifier' && this.variables.get(e.name)?.type === 'TSStringKeyword';
	}

	private timer(
		n: B.CallExpression,
		name: string,
		args: B.CallExpression['arguments'],
	): B.Node | void {
		if (!TIMERS.has(name)) return;
		const [f, delay, ...more] = args as B.Expression[];
		if (!f || more.length > 3 || (!name.startsWith('clear') && this.isText(f))) return;
		if (name === 'queueMicrotask') return support('QueueJob', [f]);
		if (name.startsWith('clear')) return support('TimerStop', [f]);
		const repeats = { type: 'BooleanLiteral', value: name === 'setInterval' } as B.BooleanLiteral;
		return Object.assign(support('TimerStart', [f, delay ?? zero(), repeats, ...more]), {
			loc: n.loc ?? null,
		});
	}

	/** `new Promise((resolve, reject) => { ... })`: the same function, given the promise to settle. */
	private create(file: HandFile, n: B.NewExpression): B.Node | void {
		const [executor] = n.arguments;
		if (!executor || executor.type === 'SpreadElement') return;
		const gives = this.gives(n);
		const p = this.project.names.fresh('promise');
		const settle = (name: string): B.ArrowFunctionExpression => {
			const value = this.project.names.fresh('value');
			return arrow(
				[id(value)],
				block([
					{
						type: 'ExpressionStatement',
						expression: support(name, [id(p), id(value)]),
					} as B.Statement,
				]),
			);
		};
		this.project.note(
			file,
			n,
			'A promise is a Dictionary that the support module settles, and what waits for it runs from a queue in the order TypeScript has',
		);
		const names = ['PromiseResolve', 'PromiseReject'];
		if (!isFunction(executor) || executor.params.some((q) => q.type !== 'Identifier')) {
			const call = {
				type: 'CallExpression',
				callee: executor,
				arguments: names.map(settle),
			} as unknown as B.CallExpression;
			const body = block([{ type: 'ExpressionStatement', expression: call } as B.Statement]);
			return keep(support('PromiseNew', [arrow([id(p)], body)]), gives);
		}
		const f = executor as B.ArrowFunctionExpression;
		const before: B.Statement[] = [];
		f.params.forEach((q, i) => {
			const { name } = q as B.Identifier;
			const support1 = names[i];
			if (!support1) return;
			if (redeclared(f, name)) before.push(variable('const', name, settle(support1)));
			else
				rewrite(f, (m, parent, key) => {
					const given = m.type === 'ReturnStatement' ? m.argument : null;
					if (given?.type === 'CallExpression' && isNamed(given.callee, name))
						return block([
							{ type: 'ExpressionStatement', expression: given } as B.ExpressionStatement,
							{ type: 'ReturnStatement', argument: null } as B.ReturnStatement,
						]);
					if (m.type === 'CallExpression' && isNamed(m.callee, name))
						return support(support1, [id(p), ...m.arguments]);
					if (m.type !== 'Identifier' || m.name !== name || key === 'params') return;
					const { computed } = (parent ?? {}) as { computed?: boolean };
					if ((key === 'property' || key === 'key') && !computed) return;
					return settle(support1);
				});
		});
		const body: B.Statement[] =
			f.body.type === 'BlockStatement'
				? f.body.body
				: [{ type: 'ExpressionStatement', expression: f.body } as B.Statement];
		const made = {
			...f,
			params: [id(p)],
			body: { ...block([...before, ...body]), loc: f.body.loc },
			expression: false,
		};
		return keep(support('PromiseNew', [made as unknown as B.Expression]), gives);
	}
}

const zero = (): B.Expression => ({ type: 'NumericLiteral', value: 0 }) as B.NumericLiteral;

const text = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;

const keep = (call: SupportCall, promises: B.TSType | null): B.Node =>
	Object.assign(call, { promises });

function promiseOf(gives: B.TSType): B.TSType {
	return {
		...typeRef('Promise'),
		typeParameters: { type: 'TSTypeParameterInstantiation', params: [gives] },
	} as unknown as B.TSType;
}

/** The entry of allSettled's array: an object. */
const settled = (): B.TSType => {
	const has = (name: string, type: B.TSType): B.Node =>
		({ type: 'TSPropertySignature', key: id(name), typeAnnotation: typed(type) }) as B.Node;
	const members = [has('status', keyword('String')), has('value', ANY), has('reason', ANY)];
	return { type: 'TSTypeLiteral', members } as B.TSTypeLiteral;
};

function literalType(e: B.Node | undefined): B.TSType | null {
	const name = {
		NumericLiteral: 'Number',
		StringLiteral: 'String',
		TemplateLiteral: 'String',
		BooleanLiteral: 'Boolean',
	}[e?.type as 'NumericLiteral'] as 'Number' | undefined;
	return name ? keyword(name) : null;
}

/** A callback whose first parameter takes the value a promise gives. */
function takes(f: B.Expression, gives: B.TSType | null): B.Expression {
	const [first] = isFunction(f) ? f.params : [];
	if (gives && first?.type === 'Identifier' && !first.typeAnnotation)
		first.typeAnnotation = typed(gives);
	return isUndefined(f) ? nothing() : f;
}

const isNamed = (n: B.Node, name: string): boolean => n.type === 'Identifier' && n.name === name;

const isUndefined = (e: B.Node): boolean =>
	e.type === 'NullLiteral' || (e.type === 'Identifier' && e.name === 'undefined');

/** A callback that takes what a promise was rejected with. */
function catches(f: B.Expression): B.Expression {
	const [first] = isFunction(f) ? f.params : [];
	if (isFunction(f) && first?.type === 'Identifier') f.params[0] = typedError(first);
	return f;
}

/** What `(r) => r.text()` gives of a Response: a text. */
function bodyText(f: B.Function, given: B.TSType | null): B.TSType | null {
	const { body } = f as B.ArrowFunctionExpression;
	const last = body.type === 'BlockStatement' ? body.body.at(-1) : null;
	const e = last ? (last.type === 'ReturnStatement' ? last.argument : null) : body;
	const [r] = f.params;
	if (e?.type !== 'CallExpression' || e.callee.type !== 'MemberExpression') return null;
	if (r?.type !== 'Identifier' || !isNamed(e.callee.object, r.name)) return null;
	if (given?.type !== 'TSTypeReference' || !isNamed(given.typeName, ' Response')) return null;
	return isNamed(e.callee.property, 'text') ? keyword('String') : null;
}

const redeclared = (f: B.Function, name: string): boolean =>
	find(f.body, (n): n is B.Node => {
		if (n.type === 'VariableDeclarator') return n.id.type === 'Identifier' && n.id.name === name;
		return isFunction(n) && n.params.some((p) => p.type === 'Identifier' && p.name === name);
	}).length > 0;
