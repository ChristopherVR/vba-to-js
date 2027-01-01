// Says what a variable was declared as where TypeScript believes that it has one value only:
//
//   if (token.kind === Kind.Open) {
//       next();
//       if ((token.kind as Kind) !== Kind.Close) ...
//
// A comparison the translator built knows the declared type (`declared`); this pass follows the
// statements of each function as TypeScript does and writes the type only where it is needed.
import { changedIn, ExpressionNarrowing } from './narrowed-expressions';
import { castTo, type ClassMember, type Expr, type IfStmt, type Stmt } from './ast';
import {
	believe,
	doubt,
	excludes,
	give,
	isSame,
	join,
	placeOf,
	valueOf,
	type Beliefs,
} from './narrowed';

interface Target {
	readonly label: string | undefined;
	readonly isLoop: boolean;
	left: Beliefs;
	next: Beliefs;
}

type Arrow = Extract<Expr, { kind: 'arrow' }>;
type Case<K extends Stmt['kind']> = Extract<Stmt, { kind: K }>;
type Loop = Case<'while'> | Case<'for'> | Case<'doWhile'> | Case<'forOf'>;
type Jump = { readonly kind: 'break' | 'continue'; readonly label?: string | undefined };

/** How often a loop is followed, and how deep loops in loops are, before it is taken as a whole. */
const PASSES = 8;
const DEEPEST = 4;

class FunctionNarrowing extends ExpressionNarrowing {
	private readonly targets: Target[] = [];
	private label: string | undefined;
	private depth = 0;
	private readonly changes = new WeakMap<object, ReadonlySet<string>>();
	/** The constants declared so far, which a function written here knows too. */
	private readonly constants = new Set<string>();
	/** The statements of the function from the one being followed. */
	private ahead: readonly Stmt[] = [];

	/** The statements of the whole function. */
	all(body: readonly Stmt[]): readonly Stmt[] {
		return body.map((s, i) => {
			this.ahead = body.slice(i);
			return this.statement(s);
		});
	}

	private list(body: readonly Stmt[]): readonly Stmt[] {
		return body.map((s) => this.statement(s));
	}

	/** A function knows what holds of each variable that is not assigned from here on. */
	protected arrow(e: Arrow): Expr {
		const inside = new FunctionNarrowing(e.body);
		const later = changedIn(this.ahead);
		const known = [...(this.now ?? [])].filter(
			([place]) => !/[.[]/.test(place) && (this.constants.has(place) || !later.has(place)),
		);
		inside.now = new Map(known);
		const { body } = e;
		return { ...e, body: isList(body) ? inside.all(body) : inside.expr(body) };
	}

	/** Forgets what a part of the function may change, run any number of times. */
	private forget(...parts: readonly unknown[]): void {
		for (const part of parts) {
			if (typeof part !== 'object' || part === null) continue;
			let found = this.changes.get(part);
			if (!found) this.changes.set(part, (found = changedIn(part)));
			for (const place of found) this.now = give(this.now, place);
		}
	}

	private statement(s: Stmt): Stmt {
		const { label } = this;
		this.label = undefined;
		switch (s.kind) {
			case 'expr':
				return { ...s, expr: this.expr(s.expr) };
			case 'var':
				return this.variable(s);
			case 'if':
				return this.branches(s);
			case 'while':
			case 'for':
			case 'doWhile':
			case 'forOf':
				return this.loop(s, label);
			case 'switch':
				return this.select(s, label);
			case 'return':
			case 'throw': {
				const value = s.value && this.expr(s.value);
				this.now = null;
				return { ...s, ...(value && { value }) } as Stmt;
			}
			case 'break':
			case 'continue':
				this.jump(s);
				return s;
			case 'try':
				return this.attempt(s);
			case 'block':
				return { ...s, body: this.list(s.body) };
			case 'labeled': {
				this.label = s.label;
				if (/^(?:while|for|doWhile|forOf|switch)$/.test(s.body.kind))
					return { ...s, body: this.statement(s.body) };
				const at = this.enter(s.label, false);
				const body = this.statement(s.body);
				this.leave(at);
				return { ...s, body };
			}
			case 'function':
			case 'class':
				return widenStatement(s);
			default:
				return s;
		}
	}

	private variable(s: Case<'var'>): Stmt {
		if (!s.init) return s;
		const init = this.expr(s.init);
		if (s.keyword === 'const') this.constants.add(s.name);
		this.gives(s.name, this.belief(s.init, s.keyword === 'let' || !!s.type));
		return { ...s, init };
	}

	private branches(s: IfStmt): IfStmt {
		const { expr: test, yes, no } = this.test(s.test);
		this.now = yes;
		const then = this.list(s.then);
		const after = this.now;
		this.now = no;
		const other = s.else;
		if (!other) {
			this.now = join(after, no);
			return { ...s, test, then };
		}
		const rest = 'kind' in other ? this.branches(other) : this.list(other);
		this.now = join(after, this.now);
		return { ...s, test, then, else: rest };
	}

	private enter(label: string | undefined, isLoop: boolean): Target {
		const at: Target = { label, isLoop, left: null, next: null };
		this.targets.push(at);
		return at;
	}

	private leave(at: Target): void {
		this.targets.pop();
		this.now = join(this.now, at.left);
	}

	private jump({ kind, label }: Jump): void {
		const at = [...this.targets]
			.reverse()
			.find((t) =>
				label ? t.label === label : t.isLoop || (kind === 'break' && t.label === undefined),
			);
		if (at && kind === 'break') at.left = join(at.left, this.now);
		else if (at) at.next = join(at.next, this.now);
		this.now = null;
	}

	/** A loop is followed again until nothing new gets to its start. */
	private loop(s: Loop, label: string | undefined): Stmt {
		const init = s.kind === 'for' && s.init ? this.expr(s.init) : undefined;
		const right = s.kind === 'forOf' ? this.expr(s.right) : undefined;
		const first = this.now;
		this.forget(s);
		// (Most often nothing is believed of what the loop changes.)
		let entry = isSame(first, this.now) || this.depth >= DEEPEST ? this.now : first;
		this.depth++;
		for (let i = 0; i < PASSES && entry !== null; i++) {
			this.now = entry;
			const { written, back } = this.pass(s, label);
			const next = join(entry, back);
			if (isSame(next, entry)) {
				this.depth--;
				return { ...written, ...(init && { init }), ...(right && { right }) } as Stmt;
			}
			entry = next;
		}
		this.now = first;
		this.forget(s);
		const { written } = this.pass(s, label);
		this.depth--;
		return { ...written, ...(init && { init }), ...(right && { right }) } as Stmt;
	}

	/** One time through a loop; `back` is what holds when it starts again. */
	private pass(s: Loop, label: string | undefined): { written: Loop; back: Beliefs } {
		const at = this.enter(label, true);
		if (s.kind === 'doWhile') {
			const body = this.list(s.body);
			this.now = join(this.now, at.next);
			const { expr: test, yes, no } = this.test(s.test);
			this.now = no;
			this.leave(at);
			return { written: { ...s, body, test }, back: yes };
		}
		if (s.kind === 'forOf') {
			const before = this.now;
			const item = placeOf(s.left);
			if (item) this.now = give(this.now, item);
			const body = this.list(s.body);
			const back = join(this.now, at.next);
			this.now = join(before, back);
			this.leave(at);
			return { written: { ...s, body }, back };
		}
		const tested = s.test && this.test(s.test);
		if (tested) this.now = tested.yes;
		const body = this.list(s.body);
		this.now = join(this.now, at.next);
		const update = s.kind === 'for' && s.update ? this.expr(s.update) : undefined;
		const back = this.now;
		this.now = tested ? tested.no : null;
		this.leave(at);
		const written = {
			...s,
			...(tested && { test: tested.expr }),
			...(update && { update }),
			body,
		} as Loop;
		return { written, back };
	}

	private select(s: Case<'switch'>, label: string | undefined): Stmt {
		let subject = this.expr(s.subject);
		const declared = s.declared?.();
		const place = declared ? this.place(s.subject) : null;
		if (declared && place !== null) this.spell(place, declared);
		const union = !!declared?.isListed;
		const named = (v: string | null): string[] =>
			v === null ? [] : [declared?.members?.get(v) ?? v];
		const tests = s.cases.map((c) => c.tests.flatMap((t) => named(valueOf(t) ?? this.place(t))));
		const isRefused =
			place !== null && tests.flat().some((v) => excludes(this.now, place, new Set([v]), union));
		if (isRefused) subject = castTo(subject, declared?.type as string);
		const before = this.now;
		const follow = !isRefused && place !== null;
		let others = before;
		if (follow) for (const v of tests.flat()) others = doubt(others, place, v, union);
		const at = this.enter(label, false);
		this.now = null;
		const cases = s.cases.map((c, i) => {
			const values = new Set(tests[i]);
			const entry = !c.tests.length
				? others
				: follow && values.size
					? believe(before, place, values, union)
					: before;
			this.now = join(this.now, entry);
			return { ...c, body: this.list(c.body) };
		});
		if (!s.cases.some((c) => !c.tests.length)) this.now = join(this.now, others);
		this.leave(at);
		return { ...s, subject, cases };
	}

	private attempt(s: Case<'try'>): Stmt {
		const outside = this.caught;
		const before = this.now;
		this.caught = before;
		const block = this.list(s.block);
		let after = this.now;
		let thrown = this.caught;
		let handler: readonly Stmt[] | undefined;
		if (s.handler) {
			this.now = this.caught = thrown;
			handler = this.list(s.handler);
			after = join(after, this.now);
			thrown = join(thrown, this.caught);
		}
		this.caught = outside;
		this.now = after;
		if (!s.finalizer) return { ...s, block, handler };
		this.now = join(after, thrown);
		const finalizer = this.list(s.finalizer);
		// (What follows is got to only from the end of the block or of the handler.)
		this.now = after;
		this.forget(s.finalizer);
		return { ...s, block, handler, finalizer };
	}
}

const isList = (body: Expr | readonly Stmt[]): body is readonly Stmt[] => Array.isArray(body);

function widenMember(m: ClassMember): ClassMember {
	return 'body' in m ? { ...m, body: new FunctionNarrowing(m.body).all(m.body) } : m;
}

function widenStatement(s: Stmt): Stmt {
	if (s.kind === 'function') return { ...s, body: new FunctionNarrowing(s.body).all(s.body) };
	if (s.kind === 'class') return { ...s, members: s.members.map(widenMember) };
	return s;
}

/** The statements of a module, with the declared types where TypeScript has to be told them. */
export const widenNarrowed = (module: readonly Stmt[]): Stmt[] => module.map(widenStatement);
