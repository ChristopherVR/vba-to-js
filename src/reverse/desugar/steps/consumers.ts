// What takes the values of a generator or an iterator: `for ... of`, a spread, destructuring,
// `Array.from`, `yield*`, and the calls `next()`, `return()` and `throw()`. A loop asks for one
// value at a time (`while (it.moveNext()) { const x = it.current; ... }`).
import type * as B from '@babel/types';
import { spanOf } from '../../source';
import type { HandFile } from '../files';
import { block, call, find, id, isFunction, isNode, member, rewrite } from '../rewrite';
import { awaitedType } from './awaited';
import { changes } from './captures';
import { code, expression, statement } from './code';
import { exitsOf, finishBefore } from './exits';
import type { Helpers } from './helpers';
import { isListed, type Kind } from './kinds';
import type { Model } from './model';
import { isAny } from './types';

/** What a `yield*` takes its values from, for the pass that writes the generator. */
export interface Delegates {
	/** The object that steps, or null for a list. */
	readonly steps: B.Expression | null;
	readonly list: B.Expression | null;
	readonly closes: boolean;
}

const HELPERS = new Set([
	...['map', 'filter', 'take', 'drop', 'flatMap', 'reduce', 'toArray', 'forEach', 'some', 'every'],
	'find',
]);
const STEPS_CALLS = new Set(['next', 'return', 'throw']);

export class Consumers {
	private readonly kinds = new Map<B.Node, Kind | null>();
	private readonly fields = new Set<B.Node>();
	readonly delegates = new Map<B.Node, Delegates>();

	constructor(
		private readonly model: Model,
		private readonly helpers: Helpers,
	) {}

	/** Reads every place first: what a place holds is told by code that the writing changes. */
	read(): void {
		for (const file of this.model.project.files)
			for (const n of find(file.program, isNode)) {
				// `{ ...a }` takes the fields of an object, not what it iterates.
				if (n.type === 'ObjectExpression') for (const p of n.properties) this.fields.add(p);
				const e = this.fields.has(n) ? null : this.taken(n);
				if (e) this.kinds.set(n, this.model.kinds.of(file, e));
				else this.helperMethod(file, n);
			}
	}

	/** `it.map(f)`: the iterator helpers of the library are not written. */
	private helperMethod(file: HandFile, n: B.Node): void {
		if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return;
		const { object, property, computed } = n.callee;
		if (computed || property.type !== 'Identifier' || !HELPERS.has(property.name)) return;
		const kind = this.model.kinds.of(file, object);
		if (kind?.is !== 'steps' || this.isOwn(property.name)) return;
		file.bag.error(
			'subset',
			`${property.name} of an iterator has no VBA form: walk it with for ... of, or take its values into an array first ([...values].${property.name})`,
			spanOf(n),
		);
	}

	/** The expression whose values (or steps) a node takes. */
	private taken(n: B.Node): B.Expression | null {
		switch (n.type) {
			case 'ForOfStatement':
				return n.right;
			case 'SpreadElement':
				return n.argument;
			case 'YieldExpression':
				return n.delegate ? (n.argument ?? null) : null;
			case 'VariableDeclarator':
				return n.id.type === 'ArrayPattern' ? (n.init ?? null) : null;
			case 'AssignmentExpression':
				return n.left.type === 'ArrayPattern' ? n.right : null;
			case 'NewExpression':
				return n.callee.type === 'Identifier' &&
					/^(?:Set|Map)$/.test(n.callee.name) &&
					n.arguments[0]?.type !== 'SpreadElement'
					? ((n.arguments[0] as B.Expression | undefined) ?? null)
					: null;
			case 'CallExpression':
			case 'OptionalCallExpression': {
				const { callee } = n;
				if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
					return null;
				if (callee.computed || callee.property.type !== 'Identifier') return null;
				const { name } = callee.property;
				const { object } = callee;
				if (object.type === 'Identifier')
					if (
						(object.name === 'Array' && name === 'from') ||
						(object.name === 'Object' && name === 'fromEntries')
					)
						return n.arguments[0]?.type === 'SpreadElement'
							? null
							: ((n.arguments[0] as B.Expression | undefined) ?? null);
				return STEPS_CALLS.has(name) || this.isIterate(name) ? (object as B.Expression) : null;
			}
			default:
				return null;
		}
	}

	private isIterate = (name: string): boolean =>
		name === this.model.names.iterate || name === this.model.names.iterateAsync;

	write(): void {
		for (const file of this.model.project.files) this.file(file);
	}

	private file(file: HandFile): void {
		rewrite(file.program, (n) => {
			if (n.type === 'LabeledStatement' && n.body.type === 'ForOfStatement')
				return this.loop(file, n.body, n.label.name) ?? undefined;
			if (this.model.wrapped.delete(n))
				(n as B.VariableDeclarator).init = this.helpers.call(file, 'stepsOf', [
					expression('[...$list]', { list: (n as B.VariableDeclarator).init as B.Expression }),
				]);
			const only = n.type === 'ArrayExpression' && n.elements.length === 1 ? n.elements[0] : null;
			if (only?.type === 'SpreadElement') {
				// `[...count()]` is the list itself.
				const all = this.kinds.get(only);
				if (all && this.isLazy(all)) return this.list(file, only.argument, all);
			}
			if (!this.kinds.has(n)) return undefined;
			const kind = this.kinds.get(n) ?? { is: 'maybe' as const };
			switch (n.type) {
				case 'ForOfStatement':
					return this.loop(file, n, null) ?? undefined;
				case 'SpreadElement':
					n.argument = this.list(file, n.argument, kind);
					return undefined;
				case 'NewExpression':
				case 'CallExpression':
				case 'OptionalCallExpression':
					return this.call(file, n, kind) ?? undefined;
				case 'VariableDeclarator':
					n.init = this.some(file, n.id as B.ArrayPattern, n.init as B.Expression, kind);
					return undefined;
				case 'AssignmentExpression':
					n.right = this.some(file, n.left as B.ArrayPattern, n.right, kind);
					return undefined;
				case 'YieldExpression':
					this.delegate(file, n, kind);
					return undefined;
				default:
					return undefined;
			}
		});
	}

	private isLazy(kind: Kind): boolean {
		if (kind.is === 'steps') return true;
		if (kind.is === 'iterable') return this.model.iteratesLazily(kind.cls);
		return kind.is === 'maybe' && this.model.active;
	}

	/** The object that steps through what `e` gives. */
	private steps(file: HandFile, e: B.Expression, kind: Kind): B.Expression {
		if (kind.is === 'steps') return e;
		if (kind.is === 'iterable' && this.model.iteratesLazily(kind.cls))
			return this.made(e, kind.cls);
		return this.helpers.call(file, 'stepsOf', [e]);
	}

	/** `tree[Symbol.iterator]()`. */
	private made(e: B.Expression, cls: B.Class): B.Expression {
		const { iterate, iterateAsync } = this.model.names;
		return call(member(e, this.model.memberOf(cls, iterate) ? iterate : iterateAsync));
	}

	/** All values of `e`, as an array. */
	private list(file: HandFile, e: B.Expression, kind: Kind): B.Expression {
		if (this.isLazy(kind)) return this.helpers.call(file, 'listOf', [this.steps(file, e, kind)]);
		return kind.is === 'iterable' ? this.made(e, kind.cls) : e;
	}

	/** The values a pattern takes: it leaves the others where they are. */
	private some(file: HandFile, p: B.ArrayPattern, e: B.Expression, kind: Kind): B.Expression {
		if (!this.isLazy(kind) || p.elements.at(-1)?.type === 'RestElement')
			return this.list(file, e, kind);
		this.model.needs.add('finish');
		return this.helpers.call(file, 'firstOf', [
			this.steps(file, e, kind),
			{ type: 'NumericLiteral', value: p.elements.length } as B.NumericLiteral,
		]);
	}

	private call(
		file: HandFile,
		n: B.NewExpression | B.CallExpression | B.OptionalCallExpression,
		kind: Kind,
	): B.Expression | null {
		const { callee } = n;
		const [first] = n.arguments as B.Expression[];
		const name =
			callee.type !== 'Identifier' && 'property' in callee && callee.property.type === 'Identifier'
				? callee.property.name
				: '';
		if (n.type === 'NewExpression' || name === 'from' || name === 'fromEntries') {
			// (`new Set(undefined)` is an empty one.)
			const some =
				n.type === 'NewExpression' && kind.is === 'maybe' && this.isLazy(kind)
					? expression('$all ?? []', { all: first as B.Expression })
					: (first as B.Expression);
			n.arguments[0] = this.list(file, some, kind);
			return null;
		}
		const object = (callee as B.MemberExpression).object as B.Expression;
		if (this.isIterate(name)) {
			// An iterator gives itself, and so does the class of one written by hand.
			if (kind.is === 'steps') return object;
			return kind.is === 'iterable' ? null : this.helpers.call(file, 'stepsOf', [object]);
		}
		// `map.keys().next()`: the list is given steps, of which this is the first.
		if (name === 'next' && kind.is !== 'steps' && kind.is !== 'iterable' && isListed(object))
			return this.step(
				this.helpers.call(file, 'stepsOf', [expression('[...$list]', { list: object })]),
				...([name, first] as const),
			);
		if (kind.is !== 'steps' && !(kind.is === 'maybe' && this.model.active && !this.isOwn(name)))
			return null;
		return this.step(object, name, first);
	}

	/** Whether a class of the project that is no iterator has a member of that name. */
	private isOwn(name: string): boolean {
		return this.model.classes.some((c) => this.model.memberOf(c.node, name) !== undefined);
	}

	/** `it.next(value)`, `it.return(value)` and `it.throw(error)`. */
	private step(object: B.Expression, name: string, first: B.Expression | undefined): B.Expression {
		const { names, needs } = this.model;
		needs.add('step');
		needs.add('result');
		if (name === 'next') {
			needs.add('takeNext');
			if (first) needs.add('sent');
			return call(member(object, names.takeNext), first ? [first] : []);
		}
		if (name === 'return') {
			needs.add('finish');
			needs.add('takeReturn');
			return call(member(object, names.takeReturn), first ? [first] : []);
		}
		needs.add('fail');
		needs.add('takeThrow');
		return call(member(object, names.takeThrow), [
			this.model.keepsErrors ? (first ?? id('undefined')) : messageOf(first),
		]);
	}

	private delegate(file: HandFile, n: B.YieldExpression, kind: Kind): void {
		const e = n.argument as B.Expression;
		if (this.isLazy(kind))
			this.delegates.set(n, {
				...{ steps: this.steps(file, e, kind), list: null },
				closes: this.closes(kind),
			});
		else {
			n.argument = this.list(file, e, kind);
			this.delegates.set(n, { steps: null, list: n.argument, closes: false });
		}
	}

	/** Whether leaving the values of a kind early has something to run. */
	private closes(kind: Kind): boolean {
		const source = kind.is === 'steps' ? kind.source : null;
		if (source) return source.closes;
		if (kind.is === 'iterable') {
			const { iterate, iterateAsync } = this.model.names;
			const m =
				this.model.memberOf(kind.cls, iterate) ?? this.model.memberOf(kind.cls, iterateAsync);
			const own = m && this.model.source(m);
			if (own) return own.closes;
		}
		return this.model.sources.some((s) => s.lazy && s.closes);
	}

	private loop(file: HandFile, n: B.ForOfStatement, label: string | null): B.Statement | null {
		const kind = this.kinds.get(n) ?? { is: 'maybe' as const };
		if (!this.isLazy(kind)) {
			// (The loop of a label is visited by itself after this.)
			if (kind.is === 'iterable' && label === null) n.right = this.made(n.right, kind.cls);
			return null;
		}
		const { project, names, needs } = this.model;
		project.note(
			file,
			n,
			`for ... of over a generator or an iterator asks it for one value at a time (${names.moveNext} and ${names.current})`,
		);
		// A variable that keeps the iterator is what the loop asks.
		const named = this.keeps(file, n.right);
		const steps = named ?? project.names.fresh('steps');
		const item = this.item(file, n.left, steps, kind);
		awaitedType(item, n.body);
		const shared = this.shared(file, n.right);
		const exits = exitsOf(n.body, label);
		const closes = this.closes(kind);
		const leaves = exits.breaks || exits.out.length > 0;
		const jumps = exits.out.some((x) => x.type !== 'ReturnStatement');
		const finishes = closes || (shared && leaves);
		if (finishes) needs.add('finish');
		const inline = finishes && (jumps || !closes);
		const body = inline
			? finishBefore(n.body, exits, steps, names.finish, (b) => project.names.fresh(b))
			: n.body;
		const loop = statement('while ($steps.$moveNext()) { $item; $body }', {
			...{ steps, moveNext: names.moveNext, item: [item] },
			body: body.type === 'BlockStatement' && !clashes(body, item) ? body.body : [body],
		});
		// The lines of the loop are where its comments go.
		loop.loc = n.loc ?? null;
		(loop as B.WhileStatement).body.loc = n.body.loc ?? null;
		const labelled: B.Statement = label
			? ({ type: 'LabeledStatement', label: id(label), body: loop } as B.LabeledStatement)
			: loop;
		const holes = { steps, finish: names.finish, loop: [labelled] };
		const around = !finishes
			? [labelled]
			: !inline
				? code('try { $loop } finally { $steps.$finish(); }', holes)
				: closes
					? code(
							'try { $loop } catch (error) { $steps.$finish(); throw error; } $steps.$finish();',
							holes,
						)
					: exits.breaks
						? code('$loop; $steps.$finish();', holes)
						: [labelled];
		return block([
			...(named === null
				? code('const $steps = $from;', { steps, from: this.steps(file, n.right, kind) })
				: []),
			...around,
		]);
	}

	/** The name of a variable that nothing gives another value, if that is what `e` is. */
	private keeps(file: HandFile, e: B.Expression): string | null {
		if (e.type !== 'Identifier' || this.model.kinds.of(file, e)?.is !== 'steps') return null;
		const b = this.model.scope(file).of(e);
		return b?.kind === 'variable' && !changes(b) ? e.name : null;
	}

	/** `const x = steps.current`, with the type the generator says its values have. */
	private item(
		file: HandFile,
		left: B.ForOfStatement['left'],
		steps: string,
		kind: Kind,
	): B.Statement {
		const current = member(id(steps), this.model.names.current);
		const taken = left.type === 'VariableDeclaration' ? left.declarations[0]?.id : left;
		// An item that may be a list with two names is asked for what it holds.
		const value =
			taken?.type === 'ArrayPattern' && this.model.project.listClass
				? this.some(file, taken, current, { is: 'maybe' })
				: current;
		if (left.type !== 'VariableDeclaration')
			return expressionStatement({
				type: 'AssignmentExpression',
				operator: '=',
				left,
				right: value,
			} as B.Expression);
		const [v] = left.declarations as [B.VariableDeclarator];
		const type = this.itemType(kind);
		if (v.id.type === 'Identifier' && !v.id.typeAnnotation && type && !isAny(type))
			v.id.typeAnnotation = {
				type: 'TSTypeAnnotation',
				typeAnnotation: type,
			} as B.TSTypeAnnotation;
		return { ...left, declarations: [{ ...v, init: value }] };
	}

	itemType(kind: Kind): B.TSType | null {
		let node = kind.is === 'steps' ? kind.source?.node : null;
		if (kind.is === 'iterable') {
			const { iterate, iterateAsync } = this.model.names;
			const m =
				this.model.memberOf(kind.cls, iterate) ?? this.model.memberOf(kind.cls, iterateAsync);
			node = m && this.model.source(m)?.node;
		}
		return node ? this.model.itemType(node) : null;
	}

	/** Whether an iterator is a variable that something besides the loop uses. */
	private shared(file: HandFile, e: B.Expression): boolean {
		if (e.type === 'CallExpression' || e.type === 'NewExpression') return false;
		if (e.type !== 'Identifier') return true;
		const b = this.model.scope(file).of(e);
		return !b || b.kind !== 'variable' || b.uses.length > 1;
	}
}

const expressionStatement = (expression: B.Expression): B.Statement =>
	({ type: 'ExpressionStatement', expression }) as B.ExpressionStatement;

/** Whether a body declares the name of the loop variable again. */
function clashes(body: B.BlockStatement, item: B.Statement): boolean {
	const names = new Set(
		find(item, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name),
	);
	return body.body.some(
		(s) =>
			(s.type === 'VariableDeclaration' &&
				s.declarations.some((v) =>
					find(v.id, (n): n is B.Identifier => n.type === 'Identifier').some((n) =>
						names.has(n.name),
					),
				)) ||
			(s.type === 'FunctionDeclaration' && !!s.id && names.has(s.id.name)),
	);
}

/** The message of what is thrown: that is what VBA keeps of an error. */
function messageOf(e: B.Expression | undefined): B.Expression {
	if (!e) return expression("''");
	if (e.type === 'NewExpression' && e.callee.type === 'Identifier' && /Error$/.test(e.callee.name))
		return (e.arguments[0] as B.Expression | undefined) ?? expression("''");
	if (e.type === 'StringLiteral' || e.type === 'TemplateLiteral' || isFunction(e)) return e;
	return expression('(($e) as Error).message', { e });
}
