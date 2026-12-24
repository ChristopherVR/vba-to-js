// The statements of a function while a variable of its own may still hold the caller's array: what
// gives it another array sets the flag, and what changes it is followed by `if (!own) l = l2`.
import type * as B from '@babel/types';
import { results } from './array-results';
import type { Project } from './files';
import { block, copyOf, find, id, run, store, variable, type Made } from './rewrite';

/** Why a function is left as it is, and refused. */
export class NotWritten extends Error {}

export interface Flagged {
	/** The variable, the flag and the parameter. */
	readonly name: string;
	readonly flag: string;
	readonly param: string;
	readonly type: B.TSType;
	readonly isIt: (n: B.Node) => boolean;
	readonly changes: ReadonlySet<B.Node>;
	readonly assigns: (root: B.Node | null | undefined) => B.Node[];
}

const isAny = (n: B.Node): n is B.Node => !!n;

const yes = (): B.BooleanLiteral => ({ type: 'BooleanLiteral', value: true }) as B.BooleanLiteral;

const not = (argument: B.Expression): B.UnaryExpression =>
	({ type: 'UnaryExpression', operator: '!', prefix: true, argument }) as B.UnaryExpression;

export const nothing = (): B.NullLiteral => ({ type: 'NullLiteral' }) as B.NullLiteral;

export const when = (
	test: B.Expression,
	body: B.Statement[],
	alternate: B.Statement | null = null,
): B.IfStatement =>
	({ type: 'IfStatement', test, consequent: block(body), alternate }) as B.IfStatement;

const compared = (left: B.Expression, operator: string, right: B.Expression): B.Expression =>
	({ type: 'BinaryExpression', operator, left, right }) as B.BinaryExpression;

export const isNullish = (e: B.Expression, operator = '=='): B.Expression =>
	compared(e, operator, nothing());

export const notUndefined = (e: B.Expression): B.Expression => compared(e, '!==', id('undefined'));

export class FlaggedArray {
	constructor(
		private readonly project: Project,
		private readonly it: Flagged,
	) {}

	/** `last`: the last statement gives it another array for good, and needs no flag. */
	list(body: readonly B.Statement[], last = false): B.Statement[] {
		return body.flatMap((s, i) =>
			last && i === body.length - 1 && !this.changes(s) ? [s] : this.statement(s),
		);
	}

	private changes(n: B.Node | null | undefined): boolean {
		return find(n, isAny).some((x) => this.it.changes.has(x));
	}

	private assigns(n: B.Node | null | undefined): boolean {
		return this.it.assigns(n).length > 0;
	}

	private back(): B.Statement {
		const { flag, param, name } = this.it;
		const shown = Object.assign(store(id(param), id(name)), { sameArray: true });
		const back: B.IfStatement & Made = when(not(id(flag)), [run(shown)]);
		back.storesBack = true;
		return back;
	}

	private owned(): B.Statement {
		return run(store(id(this.it.flag), yes()));
	}

	private one(s: B.Statement): B.Statement {
		const out = this.list(s.type === 'BlockStatement' ? s.body : [s]);
		return s.type !== 'BlockStatement' && out.length === 1
			? (out[0] as B.Statement)
			: Object.assign(block(out), { loc: s.loc });
	}

	/** An expression that a statement takes: before it, when it changes the array. */
	private ahead(e: B.Expression, into: B.Statement[]): B.Expression {
		if (!this.changes(e)) return this.value(e);
		const kept = this.project.names.fresh('value');
		into.push(variable('const', kept, this.value(e)), this.back());
		return id(kept);
	}

	/** An expression, whose assignments set the flag as well. */
	private value(e: B.Expression): B.Expression {
		const made = this.it.assigns(e);
		if (!made.length) return e;
		if (this.changes(e)) throw new NotWritten('one expression changes and replaces it');
		for (const n of made) {
			if (
				n.type !== 'AssignmentExpression' ||
				n.operator !== '=' ||
				!this.it.isIt(n.left) ||
				results(n.right).some(this.it.isIt)
			)
				throw new NotWritten('something changes it later');
			const inner = { ...n };
			Object.assign(n, {
				type: 'SequenceExpression',
				expressions: [store(id(this.it.flag), yes()), inner],
			});
		}
		return e;
	}

	private statement(s: B.Statement): B.Statement[] {
		if (!this.changes(s) && !this.assigns(s)) return [s];
		const before: B.Statement[] = [];
		switch (s.type) {
			case 'ExpressionStatement': {
				const e = s.expression;
				if (e.type === 'AssignmentExpression' && this.it.isIt(e.left)) return this.assignment(s, e);
				s.expression = this.value(e);
				return this.changes(s) ? [s, this.back()] : [s];
			}
			case 'VariableDeclaration':
				for (const d of s.declarations) if (d.init) d.init = this.value(d.init);
				if (this.changes(s) && this.assigns(s))
					throw new NotWritten('one statement changes and replaces it');
				return this.changes(s) ? [s, this.back()] : [s];
			case 'ReturnStatement':
			case 'ThrowStatement':
				if (s.argument) s.argument = this.ahead(s.argument, before);
				return [...before, s];
			case 'BlockStatement':
				s.body = this.list(s.body);
				return [s];
			case 'IfStatement':
				s.test = this.ahead(s.test, before);
				s.consequent = this.one(s.consequent);
				if (s.alternate) s.alternate = this.one(s.alternate);
				return [...before, s];
			case 'SwitchStatement':
				s.discriminant = this.ahead(s.discriminant, before);
				for (const c of s.cases) {
					if (this.changes(c.test) || this.assigns(c.test)) break;
					c.consequent = this.list(c.consequent);
				}
				if (s.cases.some((c) => this.changes(c.test) || this.assigns(c.test))) break;
				return [...before, s];
			case 'WhileStatement': {
				const test = this.ahead(s.test, before);
				s.body = this.one(s.body);
				if (!before.length) {
					s.test = test;
					return [s];
				}
				s.test = yes();
				const leave = { type: 'BreakStatement', label: null } as B.BreakStatement;
				s.body = block([...before, when(not(test), [leave]), s.body]);
				return [s];
			}
			case 'DoWhileStatement':
				if (this.changes(s.test) || this.assigns(s.test)) break;
				s.body = this.one(s.body);
				return [s];
			case 'ForStatement':
				if ([s.init, s.test, s.update].some((e) => this.changes(e) || this.assigns(e))) break;
				s.body = this.one(s.body);
				return [s];
			case 'ForOfStatement':
			case 'ForInStatement':
				if (this.changes(s.right) || this.assigns(s.right) || this.assigns(s.left)) break;
				s.body = this.one(s.body);
				return [s];
			case 'LabeledStatement': {
				const inner = this.list([s.body]);
				if (inner.length !== 1) break;
				s.body = inner[0] as B.Statement;
				return [s];
			}
			case 'TryStatement':
				s.block.body = this.list(s.block.body);
				if (s.handler) s.handler.body.body = this.list(s.handler.body.body);
				if (s.finalizer) s.finalizer.body = this.list(s.finalizer.body);
				return [s];
			default:
				break;
		}
		throw new NotWritten('the head of a loop or a case changes it');
	}

	/** `l = value`, in the forms that may leave it as it is too. */
	private assignment(s: B.ExpressionStatement, e: B.AssignmentExpression): B.Statement[] {
		const { isIt, type } = this.it;
		const { operator, right } = e;
		if (this.assigns(right)) throw new NotWritten('one expression replaces it twice');
		const own = (): B.Expression => copyOf(e.left) as B.Expression;
		const target = (): B.LVal => ({ ...id(this.it.name) }) as B.LVal;
		const set = (value: B.Expression): B.Statement[] => {
			if (results(value).some(isIt)) throw new NotWritten('it may keep the array that it has');
			if (!this.changes(value))
				return [Object.assign(run(store(target(), value)), { loc: s.loc }), this.owned()];
			const kept = this.project.names.fresh('value');
			return [
				variable('const', kept, value, copyOf(type)),
				this.back(),
				run(store(target(), id(kept))),
				this.owned(),
			];
		};
		const named = (): B.Expression => Object.assign(own(), { name: this.it.name });
		// `l = l`, `l = l.sort()`.
		if (operator === '=' && results(right).every(isIt)) {
			if (right.type === 'Identifier') return [];
			if (right.type !== 'CallExpression')
				throw new NotWritten('it may keep the array that it has');
			return [Object.assign(run(right), { loc: s.loc }), this.back()];
		}
		if (operator === '??=' || operator === '||=') return [when(isNullish(named()), set(right))];
		if (operator === '&&=') return [when(isNullish(named(), '!='), set(right))];
		if (operator !== '=') throw new NotWritten('something changes it later');
		if (right.type === 'LogicalExpression' && right.operator !== '&&' && isIt(right.left))
			return [when(isNullish(named()), set(right.right))];
		if (right.type === 'ConditionalExpression' && !this.changes(right.test)) {
			if (isIt(right.consequent)) return [when(not(right.test), set(right.alternate))];
			if (isIt(right.alternate)) return [when(right.test, set(right.consequent))];
		}
		return set(right);
	}
}
