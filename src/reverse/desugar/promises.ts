// Promises and timers. A program that only awaits what it calls runs synchronously, and is left to
// the writers (`await f()` is `f()`). One that makes promises, starts an async function without
// waiting for it or sets a timer needs JavaScript's order, so it gets the queue of the support
// module (support-promises.ts):
//
// - an async function that is awaited where it is called stays a procedure, and its `await` runs what
//   waits in the queue until its promise is settled, as nothing else could run in between;
// - one that is started and left to go on gives a promise and is divided at its awaits (suspend.ts);
// - a procedure that no other calls runs what is left in the queue before it ends.
import type * as B from '@babel/types';
import { NameAllocator } from '../names-alloc';
import { spanOf } from '../source';
import { AsyncNames, locals, promised, returned, targetOf, unmark, type Routine } from './async-names';
import { declared, type HandFile, type Project } from './files';
import {
	block,
	copyOf,
	exported,
	find,
	giveBack,
	id,
	isFunction,
	rewrite,
	run,
	typed,
	variable,
} from './rewrite';
import { PromiseCalls, TIMERS } from './promise-calls';
import { arrow, support, typeRef } from './support-call';
import { Divider, NotDivided } from './suspend';

export function promises(project: Project): void {
	const names = new AsyncNames(project);
	if (project.files.some((file) => needsQueue(file, names))) new Promises(project, names).run();
}

const isCall = (n: B.Node): n is B.CallExpression => n.type === 'CallExpression';

/** Whether a file does what only the queue gives the right order. */
function needsQueue(file: HandFile, names: AsyncNames): boolean {
	let found = false;
	const own = new Set(find(file.program, isFunction).flatMap((f) => locals(f)));
	rewrite(file.program, (n, parent) => {
		if (found) return false;
		if (n.type === 'NewExpression' && n.callee.type === 'Identifier')
			found ||= n.callee.name === 'Promise';
		if (isFunction(n) && n.async === true && !n.generator && !/^(?:FunctionDeclaration|ClassMethod)$/.test(n.type))
			found ||= find(n.body, (a): a is B.Node => a.type === 'AwaitExpression').length > 0;
		if (!isCall(n)) return;
		const target = targetOf(n);
		if (target && parent?.type !== 'AwaitExpression' && !returnsIt(parent, n))
			found ||= names.suspends(target);
		const { callee } = n;
		if (callee.type === 'Identifier') found ||= TIMERS.has(callee.name) && !own.has(callee.name);
		if (callee.type !== 'MemberExpression' || callee.computed) return;
		const { name } = callee.property as B.Identifier;
		if (callee.object.type === 'Identifier' && callee.object.name === 'Promise')
			found ||= !/^(?:all|resolve)$/.test(name);
		else if (/^(?:then|catch|finally)$/.test(name)) found ||= !targetOf(n);
	});
	return found;
}

/** `return f()`, or `() => f()`. */
const returnsIt = (parent: B.Node | null, n: B.Node): boolean =>
	parent?.type === 'ReturnStatement' ||
	(parent?.type === 'ArrowFunctionExpression' && parent.body === n);

class Promises {
	/** Async routines called where they are awaited, and ones started and left to go on. */
	private readonly awaited = new Set<string>();
	private readonly started = new Set<string>();
	/** The name of a routine's other form, when it has both. */
	private readonly second = new Map<string, string>();
	private readonly calls: PromiseCalls;

	constructor(
		private readonly project: Project,
		private readonly names: AsyncNames,
	) {
		this.calls = new PromiseCalls(project, names, (key) => this.startedName(key));
	}

	run(): void {
		const entries = this.entries();
		this.reach();
		const touching = this.touching();
		for (const r of [...this.names.routines.values()]) if (r.async) this.forms(r);
		for (const file of this.project.files) {
			this.signatures(file);
			rewrite(file.program, (n) => {
				if (isFunction(n) && n.async && !n.generator) this.start(file, n);
				return this.calls.visit(file, n);
			});
			this.types(file);
		}
		for (const { file, node } of entries)
			if (touching.has((node.id as B.Identifier).name)) this.entry(file, node);
	}

	/** Which form of each async routine is needed, from the procedures VBA itself can call. */
	private reach(): void {
		const seen = new Set<string>();
		const walk = (root: B.Node, waiting: boolean): void => {
			rewrite(root, (n, parent) => {
				if (n !== root && isFunction(n)) {
					// Async methods and functions are walked from their calls.
					if (!this.isRoutine(n)) walk({ type: 'File', body: [n.body] } as unknown as B.Node, false);
					return false;
				}
				const target = targetOf(n);
				if (!target || !this.names.routines.get(target)?.async) return;
				const here =
					waiting &&
					(parent?.type === 'AwaitExpression' ||
						(returnsIt(parent, n) && !this.names.suspends(target)));
				need(target, here);
			});
		};
		const need = (key: string, here: boolean): void => {
			(here ? this.awaited : this.started).add(key);
			const once = `${key} ${here}`;
			if (seen.has(once)) return;
			seen.add(once);
			for (const node of this.names.routines.get(key)?.nodes ?? [])
				walk({ type: 'File', body: [node.body] } as unknown as B.Node, here);
		};
		for (const file of this.project.files) walk(file.program, false);
		for (const r of this.names.routines.values())
			if (r.async && r.nodes.some((n) => this.isExported(r.file, n))) need(r.key, true);
		for (const r of this.names.routines.values())
			if (r.async && !this.awaited.has(r.key) && !this.started.has(r.key)) need(r.key, true);
	}

	private isRoutine(n: B.Node): boolean {
		return [...this.names.routines.values()].some((r) => r.async && r.nodes.includes(n as B.Function));
	}

	private isExported(file: HandFile, n: B.Node): boolean {
		return file.program.body.some((s) => s !== n && declared(s) === n);
	}

	/** The exported functions that nothing in the program mentions: where VBA starts a run. */
	private entries(): { file: HandFile; node: B.FunctionDeclaration }[] {
		const used = new Set<string>();
		for (const { program } of this.project.files)
			rewrite(program, (n, parent, key) => {
				if (n.type === 'Identifier' && !(parent?.type === 'FunctionDeclaration' && key === 'id'))
					used.add(n.name);
			});
		return this.project.files.flatMap((file) =>
			file.program.body.flatMap((s) => {
				const node = declared(s);
				if (s === node || node.type !== 'FunctionDeclaration' || !node.id) return [];
				if (node.generator || used.has(node.id.name)) return [];
				return [{ file, node }];
			}),
		);
	}

	/** The top-level names whose code can leave something in the queue. */
	private touching(): Set<string> {
		const uses = new Map<string, Set<string>>();
		const out = new Set<string>();
		for (const { program } of this.project.files)
			for (const s of program.body) {
				const d = declared(s) as B.FunctionDeclaration;
				const names = d.id
					? [d.id.name]
					: find(d, (n): n is B.VariableDeclarator => n.type === 'VariableDeclarator').flatMap((v) =>
							v.id.type === 'Identifier' ? [v.id.name] : [],
						);
				const mentioned = new Set(
					find(d, (n): n is B.Identifier => n.type === 'Identifier').map((i) => i.name),
				);
				const direct =
					find(d, (n): n is B.Function => isFunction(n) && n.async === true).length > 0 ||
					mentioned.has('Promise') ||
					[...TIMERS].some((t) => mentioned.has(t));
				for (const name of names) {
					uses.set(name, mentioned);
					if (direct) out.add(name);
				}
			}
		for (let more = true; more; ) {
			more = false;
			for (const [name, mentioned] of uses)
				if (!out.has(name) && [...mentioned].some((m) => out.has(m))) {
					out.add(name);
					more = true;
				}
		}
		return out;
	}

	/** The name that gives a promise for a call of `key`. */
	private startedName(key: string): string | null {
		return this.second.get(key) ?? null;
	}

	/** Writes the forms of an async routine that are needed. */
	private forms(r: Routine): void {
		const both = this.awaited.has(r.key) && this.started.has(r.key);
		if (both) {
			const name = this.project.names.fresh(`${r.name}Started`);
			this.second.set(r.key, name);
			for (const node of r.nodes) this.beside(r, node, name);
		}
		for (const node of r.nodes) if (this.awaited.has(r.key)) this.wait(node);
	}

	/** The form that gives a promise, beside the one that waits. */
	private beside(r: Routine, node: B.Function, name: string): void {
		if (node.type === 'FunctionDeclaration') {
			const copy = { ...copyOf(node), id: id(name) };
			const body = r.file.program.body;
			const i = body.findIndex((s) => declared(s) === node);
			body.splice(i + 1, 0, body[i] === node ? copy : exported(copy));
			for (const user of this.project.files)
				if (user !== r.file && find(user.program, isCall).some((c) => targetOf(c) === r.key))
					this.project.share(r.file, user, [name]);
			return;
		}
		const copy = { ...copyOf(node as B.ClassMethod), key: id(name) };
		for (const { node: cls } of this.project.classes()) {
			const i = cls.body.body.indexOf(node as B.ClassMethod);
			if (i >= 0) cls.body.body.splice(i + 1, 0, copy);
		}
	}

	/** An async routine called where it is awaited: a procedure that gives the value itself. */
	private wait(node: B.Function): void {
		const f = node as B.FunctionDeclaration;
		f.async = false;
		const type = promised(returned(f));
		if (type) f.returnType = typed(type);
		rewrite(f, (n) => {
			if (isFunction(n)) return false;
			if (n.type === 'ReturnStatement' && n.argument && this.calls.isPromise(n.argument)) {
				const target = targetOf(n.argument);
				if (target && !this.names.suspends(target)) unmark(n.argument, true);
				return giveBack(support('PromiseReturn', [n.argument], type));
			}
			if (n.type === 'AwaitExpression') {
				const target = targetOf(n.argument);
				if (target && this.names.routines.get(target)?.async) unmark(n.argument, true);
			}
		});
	}

	/** An async function that gives a promise. */
	private start(file: HandFile, f: B.Function): void {
		const node = f as B.FunctionDeclaration & { expression?: boolean };
		const statements: B.Statement[] =
			node.body.type === 'BlockStatement'
				? node.body.body
				: [giveBack(node.body as unknown as B.Expression)];
		node.async = false;
		if (node.returnType) node.returnType = typed(typeRef(' Promise'));
		let whole: B.ArrowFunctionExpression;
		try {
			// Tried on a copy, as a body that cannot be divided stays as it is.
			new Divider(new NameAllocator()).divide(copyOf(statements));
			whole = new Divider(this.project.names).divide(statements);
		} catch (error) {
			if (!(error instanceof NotDivided)) throw error;
			file.bag.warning(
				'semantics',
				'This async function is started without being awaited, and VBA runs it to its end at once: what it does after its first await comes earlier than in TypeScript. A switch, a label, a finally or a loop inside a try around an await is why; await the call, or move the await out of it',
				spanOf(f),
			);
			whole = arrow([id(this.project.names.fresh('promise'))], block(statements));
		}
		node.body = block([giveBack(support('PromiseStart', [whole]))]);
		if ('expression' in node) node.expression = false;
	}

	/** Declarations without a body: an interface's and an abstract class's methods. */
	private signatures({ program }: HandFile): void {
		rewrite(program, (n) => {
			if (n.type !== 'TSMethodSignature' && n.type !== 'TSDeclareMethod') return;
			const s = n as unknown as { key: B.Node; typeAnnotation?: B.TSTypeAnnotation };
			const key = `.${(s.key as B.Identifier).name}`;
			const at = n.type === 'TSMethodSignature' ? 'typeAnnotation' : 'returnType';
			const annotation = (n as unknown as Record<string, B.TSTypeAnnotation | undefined>)[at];
			const type = promised(annotation?.typeAnnotation);
			if (type && this.awaited.has(key))
				(n as unknown as Record<string, B.TSTypeAnnotation>)[at] = typed(type);
		});
	}

	/** Every `Promise<T>` left is the type of a promise; a timer is its number. */
	private types({ program }: HandFile): void {
		rewrite(program, (n) => {
			if (n.type !== 'TSTypeReference') return;
			if (promised(n)) return typeRef(' Promise');
			const name = n.typeName;
			const last = name.type === 'Identifier' ? name.name : name.right.name;
			const text = find(n, (i): i is B.Identifier => i.type === 'Identifier').map((i) => i.name);
			if (/^Time(?:out|r)$/.test(last) || (last === 'ReturnType' && text.some((t) => TIMERS.has(t))))
				return { type: 'TSAnyKeyword' } as B.TSAnyKeyword;
		});
	}

	/** Where VBA starts a run: an empty queue first, and what is left in it last. */
	private entry(file: HandFile, f: B.FunctionDeclaration): void {
		this.project.note(
			file,
			f.id ?? f,
			'Promises and timers wait in a queue of the support module: this procedure, which VBA calls, runs what is left in it before it ends',
		);
		const start = run(support('JobsStart'));
		const finish = run(support('JobsRun'));
		const { body } = f.body;
		const exits = find(
			f.body,
			(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
			(n) => !isFunction(n),
		);
		const last = body.at(-1);
		if (!exits.length) {
			body.unshift(start);
			body.push(finish);
			return;
		}
		const value = this.project.names.fresh('result');
		if (exits.length === 1 && last?.type === 'ReturnStatement' && last === exits[0] && last.argument) {
			body.splice(-1, 1, variable('const', value, last.argument, returned(f)), finish, giveBack(id(value)));
			body.unshift(start);
			return;
		}
		// Several ways out: the procedure's own statements are a function of their own.
		const name = this.project.names.fresh(`${f.id?.name ?? 'run'}Body`);
		const inner = { ...f, id: id(name), leadingComments: null } as B.FunctionDeclaration;
		const args = f.params.map((p) => copyOf(p.type === 'AssignmentPattern' ? p.left : p));
		const own = args.map((a) => (a.type === 'RestElement' ? { ...a, type: 'SpreadElement' } : id((a as B.Identifier).name)));
		const call = { type: 'CallExpression', callee: id(name), arguments: own } as unknown as B.CallExpression;
		f.body = block(
			exits.some((r) => r.argument)
				? [start, variable('const', value, call, returned(f)), finish, giveBack(id(value))]
				: [start, run(call), finish],
		);
		const list = file.program.body;
		list.splice(list.findIndex((s) => declared(s) === f) + 1, 0, inner);
	}
}
