// A `yield` inside an expression comes first, as the end of a block, with what is evaluated before
// it kept in fields while the generator waits.
import type * as B from '@babel/types';
import { call, id, member, run, self, store } from '../rewrite';
import { code, expression } from './code';
import { Flow, hasYield, isPlace } from './flow';

export abstract class Yields extends Flow {
	protected abstract statement(s: B.Statement, labels: readonly string[]): void;
	protected abstract forOf(
		left: B.ForOfStatement['left'],
		right: B.Expression,
		body: B.Statement,
		labels: readonly string[],
	): void;

	/** An expression without its yields; `used` says whether something reads its value. */
	protected value(e: B.Expression, used = true): B.Expression {
		if (!hasYield(e)) return e;
		switch (e.type) {
			case 'YieldExpression':
				return e.delegate ? this.delegate(e, used) : this.yield(e, used);
			case 'LogicalExpression': {
				const field = this.site.field('value', 'any');
				const here = (): B.Expression => member(self(), field);
				this.set(field, this.value(e.left));
				const [more, after] = [this.block(), this.block()];
				const nullish = e.operator === '??';
				const test = nullish
					? expression('$here === undefined || $here2 === null', { here: here(), here2: here() })
					: here();
				const [yes, no] = e.operator === '||' ? [after, more] : [more, after];
				this.close({ is: 'if', test, yes, no });
				this.at = more;
				this.set(field, this.value(e.right));
				this.go(after);
				this.at = after;
				return here();
			}
			case 'ConditionalExpression': {
				const field = this.site.field('value', 'any');
				const [yes, no, after] = [this.block(), this.block(), this.block()];
				this.close({ is: 'if', test: this.value(e.test), yes, no });
				this.at = yes;
				this.set(field, this.value(e.consequent));
				this.go(after);
				this.at = no;
				this.set(field, this.value(e.alternate));
				this.go(after);
				this.at = after;
				return member(self(), field);
			}
			case 'SequenceExpression': {
				e.expressions.slice(0, -1).forEach((x) => {
					const v = this.value(x, false);
					if (!isPlace(v)) this.emit(run(v));
				});
				return this.value(e.expressions.at(-1) as B.Expression, used);
			}
			case 'AssignmentExpression':
				return this.assignment(e);
			case 'CallExpression':
			case 'NewExpression': {
				const { callee } = e;
				if (callee.type === 'MemberExpression' && !hasYield(callee.property)) {
					const receiver = this.receiver(callee.object as B.Expression);
					const args = this.parts(e.arguments as B.Expression[]);
					return {
						...e,
						callee: { ...callee, object: receiver },
						arguments: args,
					} as B.CallExpression;
				}
				if (callee.type !== 'Identifier') break;
				return { ...e, arguments: this.parts(e.arguments as B.Expression[]) } as B.CallExpression;
			}
			case 'BinaryExpression': {
				const [left, right] = this.parts([e.left as B.Expression, e.right]);
				return { ...e, left, right } as B.BinaryExpression;
			}
			case 'MemberExpression': {
				if (!e.computed) return { ...e, object: this.value(e.object as B.Expression) };
				const [object, property] = this.parts([
					e.object as B.Expression,
					e.property as B.Expression,
				]);
				return { ...e, object, property } as B.MemberExpression;
			}
			case 'ArrayExpression':
				if (e.elements.some((x) => !x)) break;
				return { ...e, elements: this.parts(e.elements as B.Expression[]) };
			case 'TemplateLiteral':
				return { ...e, expressions: this.parts(e.expressions as B.Expression[]) };
			case 'ObjectExpression': {
				if (e.properties.some((p) => p.type !== 'ObjectProperty' || p.computed)) break;
				const values = this.parts(
					e.properties.map((p) => (p as B.ObjectProperty).value as B.Expression),
				);
				return {
					...e,
					properties: e.properties.map((p, i) => ({ ...p, shorthand: false, value: values[i] })),
				} as B.ObjectExpression;
			}
			case 'UnaryExpression':
			case 'AwaitExpression':
				return { ...e, argument: this.value(e.argument) };
			case 'ParenthesizedExpression':
			case 'TSAsExpression':
			case 'TSNonNullExpression':
			case 'TSSatisfiesExpression':
			case 'TSTypeAssertion':
				return { ...e, expression: this.value(e.expression, used) };
			default:
		}
		this.site.refuse(
			e,
			`A yield inside a ${e.type} has no VBA form: give the value of the yield to a variable first`,
		);
		return e;
	}

	/** Expressions evaluated in turn: those before a yield are kept while the generator waits. */
	protected parts(list: readonly B.Expression[]): B.Expression[] {
		const last = list.map(hasYield).lastIndexOf(true);
		return list.map((e, i) => {
			if (i > last) return e;
			if ((e as B.Node).type === 'SpreadElement') {
				const s = e as unknown as B.SpreadElement;
				return { ...s, argument: this.keep(this.value(s.argument), i < last) } as never;
			}
			return this.keep(this.value(e), i < last);
		});
	}

	/**
	 * What a method is called on, or a member is set of, after the yield. An array stays where it is,
	 * as the method or the statement would change a copy.
	 */
	protected receiver(e: B.Expression): B.Expression {
		if (hasYield(e) || !this.site.mayBeList(e)) return this.keep(this.value(e), true);
		const path = (at: B.Expression): B.Expression | null => {
			if (at.type === 'Identifier' || at.type === 'ThisExpression') return at;
			if (at.type !== 'MemberExpression') return null;
			const object = path(at.object as B.Expression);
			if (!object || !at.computed) return object && { ...at, object };
			return { ...at, object, property: this.keep(at.property as B.Expression, true) };
		};
		return path(e) ?? this.keep(e, true);
	}

	protected keep(e: B.Expression, needed: boolean): B.Expression {
		if (!needed || /Literal$/.test(e.type) || e.type === 'ThisExpression') return e;
		if (isPlace(e) && this.site.isList(e)) return e;
		if (this.site.fixed(e)) return e;
		const field = this.site.field('kept', 'any');
		this.set(field, e);
		return member(self(), field);
	}

	protected assignment(e: B.AssignmentExpression): B.Expression {
		let { left } = e;
		if (left.type === 'MemberExpression') {
			left = {
				...left,
				object: this.receiver(left.object as B.Expression),
				...(left.computed && {
					property: this.keep(this.value(left.property as B.Expression), true),
				}),
			} as B.MemberExpression;
		}
		if (e.operator === '=') return { ...e, left, right: this.value(e.right) };
		if (/^(?:&&|\|\||\?\?)=$/.test(e.operator)) {
			this.site.refuse(e, `A yield after ${e.operator} has no VBA form: write the test as an if`);
			return e;
		}
		// `x += yield y` adds to what x was before.
		const before = this.keep(left as B.Expression, true);
		return store(
			left as B.LVal,
			{
				type: 'BinaryExpression',
				operator: e.operator.slice(0, -1),
				left: before,
				right: this.value(e.right),
			} as B.BinaryExpression,
		);
	}

	protected yield(e: B.YieldExpression, used: boolean): B.Expression {
		const value = e.argument ? this.value(e.argument) : id('undefined');
		const then = this.block();
		this.close({ is: 'yield', value, then });
		this.at = then;
		const { closing, failing, failure } = this.site.fields;
		if (this.site.fails && this.region) {
			this.guarded = true;
			const [thrown, next] = [this.block(), this.block()];
			this.close({ is: 'if', test: member(self(), failing), yes: thrown, no: next });
			this.at = thrown;
			this.set(failing, expression('false'));
			const error = this.site.keepsErrors ? 'this.$failure' : 'new Error(this.$failure)';
			this.close({ is: 'throw', value: expression(error, { failure }) });
			this.catchers.push(then);
			this.at = next;
		}
		const through = this.lasts(null);
		const region = this.region;
		if (this.site.finishes && through.length && region) {
			let left = this.leaving.get(region);
			const next = this.block();
			if (!left) {
				left = this.block();
				this.leaving.set(region, left);
				const here = this.at;
				this.at = left;
				this.set(closing, expression('false'));
				this.end(through);
				this.at = here;
			}
			this.close({ is: 'if', test: member(self(), closing), yes: left, no: next });
			this.closers.push(then);
			this.at = next;
		}
		if (!used || !this.site.sends) return id('undefined');
		this.usesSent = true;
		return member(self(), this.site.names.sent);
	}

	/** `yield* inner`: each value of the inner one, and then what it returns. */
	protected delegate(e: B.YieldExpression, used: boolean): B.Expression {
		const d = this.site.delegate(e);
		if (!d?.steps) {
			const item = this.site.field('item', 'any');
			this.forOf(
				member(self(), item),
				d?.list ?? (e.argument as B.Expression),
				run({
					type: 'YieldExpression',
					delegate: false,
					argument: member(self(), item),
				} as B.YieldExpression),
				[],
			);
			return id('undefined');
		}
		const { names } = this.site;
		const inner = this.site.field('inner', 'any');
		this.set(inner, this.value(d.steps));
		const steps = (): B.Expression => member(self(), inner);
		const next = (): B.Expression => call(member(steps(), names.moveNext));
		const one: B.Expression = {
			type: 'YieldExpression',
			delegate: false,
			argument: member(steps(), names.current),
		} as B.YieldExpression;
		const turn = this.site.sends ? run(store(member(steps(), names.sent), one)) : run(one);
		// `finish` clears what the inner one returned.
		const result = used ? this.site.field('result', 'any') : null;
		const kept = result ? run(store(member(self(), result), member(steps(), names.current))) : null;
		const holes = { steps: steps(), steps2: steps(), next: next(), next2: next(), turn: [turn] };
		let body: B.Statement[];
		if (this.site.fails) {
			// What `throw()` gives this one goes to the inner one, which may go on.
			const more = this.site.field('more', 'any');
			const thrown = this.site.field('thrown', 'any');
			body = code(
				`this.$more = $next;
				while (this.$more) {
					this.$thrown = undefined;
					try { $turn } catch (error) { this.$thrown = ${this.site.keepsErrors ? 'error' : '(error as Error).message'}; }
					if (this.$thrown === undefined) this.$more = $next2;
					else this.$more = $steps.$fail(this.$thrown);
				}`,
				{ ...holes, more, thrown, fail: names.fail },
			);
		} else body = code('while ($next) { $turn }', holes);
		if (kept) body.push(kept);
		if (this.site.finishes && d.closes)
			body = code('try { $body } finally { $steps.$finish(); }', {
				...{ body, steps: steps(), finish: names.finish },
			});
		// Built code has no declaration to resolve: its `catch` is known by this place alone.
		for (const s of body) this.statement(s, []);
		return result ? member(self(), result) : id('undefined');
	}
}
