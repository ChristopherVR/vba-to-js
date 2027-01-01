// `for await (const v of channel)` over an object whose class has a `[Symbol.asyncIterator]` written by
// hand: its `next()` gives a promise, and may wait for something that comes later. The loop says what
// it does: `for (const it = channel;;) { const step = await it.next(); if (step.done) break; ... }`.
// (What an async generator gives is the affair of steps/.)
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { NameIndex, nameOf } from './name-index';
import {
	block,
	call,
	copyOf,
	find,
	id,
	isFunction,
	keyName,
	member,
	rewrite,
	variable,
} from './rewrite';
import { keyword } from './support-call';

const TYPES = /^(?:AsyncIterator|AsyncIterable|AsyncIterableIterator|IteratorResult)$/;

const isAsyncKey = (n: B.Node): boolean =>
	n.type === 'MemberExpression' &&
	!n.computed &&
	n.object.type === 'Identifier' &&
	n.object.name === 'Symbol' &&
	nameOf(n.property) === 'asyncIterator';

interface Stream {
	readonly cls: B.ClassDeclaration;
	readonly method: B.ClassMethod;
	/** Whether the object is its own iterator, or one that only asks it. */
	readonly isItself: boolean;
}

export function asyncStreams(project: Project): void {
	const found = new Map<string, Stream>();
	for (const { node, name } of project.classes()) {
		const method = node.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.computed && isAsyncKey(m.key),
		);
		if (method && !method.generator)
			found.set(name, { cls: node, method, isItself: asksItself(method) });
	}
	if (found.size) new Streams(project, found).apply();
}

/** `{ return this; }` and `{ return { next: () => this.next() }; }`. */
function asksItself({ body }: B.ClassMethod): boolean {
	const [s, more] = body.body;
	const given = s?.type === 'ReturnStatement' && !more && s.argument ? plain(s.argument) : null;
	if (given?.type === 'ThisExpression') return true;
	if (given?.type !== 'ObjectExpression' || given.properties.length !== 1) return false;
	const [p] = given.properties;
	if (!p || p.type === 'SpreadElement' || keyName(p) !== 'next') return false;
	const f = p.type === 'ObjectProperty' ? plain(p.value) : null;
	const made = f?.type === 'ArrowFunctionExpression' ? plain(f.body) : null;
	return (
		made?.type === 'CallExpression' &&
		made.callee.type === 'MemberExpression' &&
		made.callee.object.type === 'ThisExpression' &&
		nameOf(made.callee.property) === 'next'
	);
}

class Streams {
	private readonly index: NameIndex;
	private readonly generators: boolean;

	constructor(
		private readonly project: Project,
		private readonly found: ReadonlyMap<string, Stream>,
	) {
		this.index = new NameIndex(project);
		this.generators = project.files.some(({ program }) =>
			find(program, isFunction).some((f) => 'generator' in f && !!f.generator),
		);
	}

	apply(): void {
		const { project, found } = this;
		const steps = new Map<Stream, string>();
		for (const s of found.values()) steps.set(s, project.names.fresh('asyncSteps'));
		const next = project.names.fresh('nextStep');
		const loops = project.files.flatMap(({ program }) =>
			this.streamsIn(program).map(([n, s]) => ({ n, s })),
		);
		// A class that steps in some other way too is left as it is.
		const used = new Set(loops.map((l) => l.s));
		for (const { program } of project.files) {
			const calls = find(
				program,
				(n): n is B.MemberExpression => n.type === 'MemberExpression' && !n.computed,
			).filter((m) => nameOf(m.property) === 'next' && this.isStream(m.object, program, used));
			for (const m of calls) m.property = id(next);
			rewrite(program, (n) => {
				if (n.type !== 'MemberExpression' || !n.computed || !isAsyncKey(n.property)) return;
				const s = this.of(n.object, program);
				if (s && used.has(s)) Object.assign(n, { property: id(steps.get(s)!), computed: false });
			});
		}
		for (const { n, s } of loops) this.loop(n, s, steps.get(s)!, s.isItself ? next : 'next');
		for (const s of used) this.settle(s, steps.get(s)!, next);
	}

	private streamsIn(program: B.Program): [B.ForOfStatement, Stream][] {
		return find(
			program,
			(n): n is B.ForOfStatement => n.type === 'ForOfStatement' && n.await,
		).flatMap((n) => {
			const s = this.of(n.right, program);
			return s ? [[n, s] as [B.ForOfStatement, Stream]] : [];
		});
	}

	private isStream(e: B.Node, program: B.Program, used: ReadonlySet<Stream>): boolean {
		const s = this.of(e, program);
		return !!s && used.has(s);
	}

	/** The class with an async iterator that a value is of. */
	private of(node: B.Node, program: B.Program): Stream | null {
		const e = plain(node);
		if (e.type === 'NewExpression') return this.named(e.callee);
		if (e.type === 'ThisExpression')
			return (
				[...this.found.values()].find((s) => find(s.cls, (n): n is B.Node => n === e).length > 0) ??
				null
			);
		if (e.type === 'CallExpression') {
			const f = this.index.target(e);
			return f?.returnType
				? this.typed(f.returnType)
				: f
					? this.first(this.index.results(f), program)
					: null;
		}
		const b = e.type === 'Identifier' ? this.index.binding(e) : null;
		if (b) {
			const at = b.node.type === 'VariableDeclarator' ? b.node.id : b.node;
			const p = at.type === 'AssignmentPattern' ? at.left : at;
			const t = p.type === 'Identifier' ? p.typeAnnotation : null;
			if (t) return this.typed(t);
			const init = b.node.type === 'VariableDeclarator' ? b.node.init : null;
			return init && plain(init) !== e ? this.of(init, program) : null;
		}
		// A field: the one stream of a program without generators.
		const only = [...this.found.values()];
		return e.type === 'MemberExpression' && !this.generators && only.length === 1 && this.isField(e)
			? (only[0] as Stream)
			: null;
	}

	private first(all: readonly B.Node[], program: B.Program): Stream | null {
		for (const e of all) {
			const s = this.of(e, program);
			if (s) return s;
		}
		return null;
	}

	/** Whether a field of the program is declared with a class that streams, or made as one. */
	private isField(e: B.MemberExpression): boolean {
		const name = nameOf(e.property, e.computed);
		return this.project
			.classes()
			.some(({ node }) =>
				node.body.body.some(
					(m) =>
						m.type === 'ClassProperty' &&
						keyName(m) === name &&
						!!(m.typeAnnotation
							? this.typed(m.typeAnnotation)
							: m.value?.type === 'NewExpression' && this.named(m.value.callee)),
				),
			);
	}

	private named(e: B.Node): Stream | null {
		return (e.type === 'Identifier' && this.found.get(e.name)) || null;
	}

	private typed(t: B.Node): Stream | null {
		if (t.type === 'TSTypeAnnotation') return this.typed(t.typeAnnotation);
		return t.type === 'TSTypeReference' ? this.named(t.typeName) : null;
	}

	/** Writes the loop as one that asks for each step. */
	private loop(n: B.ForOfStatement, s: Stream, steps: string, next: string): void {
		const { names } = this.project;
		const [it, step] = [names.fresh('source'), names.fresh('step')];
		const source = s.isItself ? n.right : call(member(n.right, steps));
		const value = member(id(step), 'value');
		const left =
			n.left.type === 'VariableDeclaration'
				? {
						...n.left,
						declarations: n.left.declarations.map((d) => ({ ...d, init: value })),
					}
				: {
						type: 'ExpressionStatement',
						expression: { type: 'AssignmentExpression', operator: '=', left: n.left, right: value },
					};
		const asked = { type: 'AwaitExpression', argument: call(member(id(it), next)) };
		const body = n.body.type === 'BlockStatement' ? n.body.body : [n.body];
		const made = {
			...{ type: 'ForStatement', test: null, update: null, loc: n.loc },
			init: variable('const', it, source),
			body: {
				...block([
					variable('const', step, asked as B.AwaitExpression, copyOf(keyword('Any'))),
					{
						type: 'IfStatement',
						test: member(id(step), 'done'),
						consequent: { type: 'BreakStatement' },
					} as B.IfStatement,
					left as B.Statement,
					...body,
				]),
				loc: n.body.loc,
			},
		};
		const node = n as unknown as Record<string, unknown>;
		for (const key of ['left', 'right', 'await']) delete node[key];
		Object.assign(node, made);
	}

	/** Gives the members of the class plain names, and takes the types of iterators out of it. */
	private settle({ cls, method, isItself }: Stream, steps: string, next: string): void {
		for (const m of cls.body.body)
			if (m.type === 'ClassMethod' && keyName(m) === 'next') m.key = id(next);
		if (isItself) cls.body.body = cls.body.body.filter((m) => m !== method);
		else Object.assign(method, { key: id(steps), computed: false });
		cls.implements = (cls.implements ?? []).filter(
			(i) =>
				i.type !== 'TSExpressionWithTypeArguments' ||
				i.expression.type !== 'Identifier' ||
				!TYPES.test(i.expression.name),
		);
		rewrite(cls, (n) =>
			n.type === 'TSTypeReference' &&
			n.typeName.type === 'Identifier' &&
			TYPES.test(n.typeName.name)
				? copyOf(keyword('Any'))
				: undefined,
		);
	}
}
