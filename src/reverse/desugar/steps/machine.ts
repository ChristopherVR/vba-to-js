// A generator's body as states: a statement that holds a `yield`, or a jump past one, is taken
// apart into the blocks it runs, and every other statement stays as it is written.
import type * as B from '@babel/types';
import { id, member, run, self, store } from '../rewrite';
import { patternNames } from './bindings';
import type { Block } from './blocks';
import { code, expression } from './code';
import { isLoop } from './exits';
import { hasYield, isPlace, type Region, type Target } from './flow';
import { Yields } from './yields';

export class Machine extends Yields {
	build(body: B.BlockStatement): void {
		this.list(body.body);
		this.close({ is: 'done', value: null });
	}

	private list(body: readonly B.Statement[]): void {
		for (const s of body)
			if (s.type === 'FunctionDeclaration' && s.id) {
				// A function in the generator keeps the variables around it: they are fields too.
				this.site.hoist([s.id]);
				const value = { ...s, type: 'FunctionExpression', id: null };
				this.emit(run(store(s.id, value as unknown as B.FunctionExpression)));
			}
		for (const s of body) if (s.type !== 'FunctionDeclaration') this.statement(s, []);
	}

	protected statement(s: B.Statement, labels: readonly string[]): void {
		if (this.at.end) this.at = this.block();
		if (s.type === 'VariableDeclaration') return this.declaration(s);
		if (s.type === 'LabeledStatement' && takenApart(s))
			return this.statement(s.body, [...labels, s.label.name]);
		if (s.type !== 'ThrowStatement' && !takenApart(s)) return this.emit(s);
		switch (s.type) {
			case 'BlockStatement':
				if (!labels.length) return this.list(s.body);
				return this.inside('block', labels, null, (leave) => {
					this.list(s.body);
					this.go(leave);
				});
			case 'ExpressionStatement': {
				const e = this.value(s.expression, false);
				if (e.type !== 'Identifier' && !isPlace(e)) this.emit({ ...s, expression: e });
				return;
			}
			case 'IfStatement': {
				const test = this.value(s.test);
				const [yes, no, after] = [this.block(), this.block(), this.block()];
				this.close({ is: 'if', test, yes, no });
				this.at = yes;
				this.statement(s.consequent, []);
				this.go(after);
				this.at = no;
				if (s.alternate) this.statement(s.alternate, []);
				this.go(after);
				this.at = after;
				return;
			}
			case 'WhileStatement':
				return this.loop(labels, { test: s.test, body: () => this.statement(s.body, []) });
			case 'DoWhileStatement':
				return this.loop(labels, {
					...{ test: s.test, last: true },
					body: () => this.statement(s.body, []),
				});
			case 'ForStatement':
				if (s.init?.type === 'VariableDeclaration') this.declaration(s.init);
				else if (s.init) this.emit(run(this.value(s.init)));
				return this.loop(labels, {
					test: s.test ?? null,
					body: () => this.statement(s.body, []),
					update: () => {
						if (s.update) this.emit(run(this.value(s.update)));
					},
				});
			case 'ForOfStatement':
				return this.forOf(s.left, s.right, s.body, labels);
			case 'ForInStatement':
				return this.forOf(
					s.left,
					expression('Object.keys($value)', { value: s.right }),
					s.body,
					labels,
				);
			case 'SwitchStatement':
				return this.switch(s, labels);
			case 'TryStatement':
				return this.try(s);
			case 'ReturnStatement':
				return this.return(s.argument ?? null);
			case 'ThrowStatement':
				return this.close({ is: 'throw', value: this.value(s.argument) });
			case 'BreakStatement':
			case 'ContinueStatement':
				return this.jump(s);
			default:
				this.site.refuse(
					s,
					`A yield inside a ${s.type} has no VBA form: write it in a block, a loop, an if, a switch or a try`,
				);
		}
	}

	private declaration(s: B.VariableDeclaration): void {
		for (const v of s.declarations) {
			this.site.hoist(patternNames(v.id));
			// `let x;` in a loop is undefined again each turn.
			const init = v.init ?? (this.targets.some((t) => t.kind === 'loop') ? id('undefined') : null);
			if (!init || s.declare) continue;
			const value = this.value(init);
			this.emit(
				Object.assign(run(store(v.id as B.LVal, value)), {
					loc: v === s.declarations[0] ? s.loc : null,
				}),
			);
		}
	}

	private inside(
		kind: Target['kind'],
		labels: readonly string[],
		again: Block | null,
		body: (leave: Block) => void,
	): void {
		const leave = this.block();
		this.targets.push({ kind, labels, leave, again, region: this.region });
		body(leave);
		this.targets.pop();
		this.at = leave;
	}

	private loop(
		labels: readonly string[],
		l: { test: B.Expression | null; last?: boolean; body(): void; update?(): void },
	): void {
		const head = this.block();
		const again = l.last || l.update ? this.block() : head;
		this.enter(head);
		this.inside('loop', labels, again, (leave) => {
			const test = (): void => {
				const { test: t } = l;
				if (!t || (t.type === 'BooleanLiteral' && t.value)) return;
				const yes = this.block();
				this.close({ is: 'if', test: this.value(t), yes, no: leave });
				this.at = yes;
			};
			if (!l.last) test();
			l.body();
			if (again !== head) {
				this.enter(again);
				l.update?.();
				if (l.last) test();
			}
			this.go(head);
		});
	}

	/** A loop over a list goes by the position in it: what `For Each` keeps, VBA does not give. */
	protected forOf(
		left: B.ForOfStatement['left'],
		right: B.Expression,
		body: B.Statement,
		labels: readonly string[],
	): void {
		let items = this.value(right);
		const list = this.site.isList(right);
		if (!list || !this.site.live(right)) {
			const field = this.site.field('items', 'list');
			this.set(field, list ? items : expression('[...$items]', { items }));
			items = member(self(), field);
		}
		const position = this.site.field('position', 'number');
		const again = (): B.Expression => (items === right ? right : member(self(), fieldOf(items)));
		this.set(position, expression('0'));
		this.loop(labels, {
			test: expression('this.$position < $items.length', { position, items: again() }),
			body: () => {
				const item = expression('$items[this.$position]', { position, items: again() });
				if (left.type === 'VariableDeclaration')
					this.declaration({
						...left,
						declarations: left.declarations.map((v) => ({ ...v, init: item })),
					});
				else this.emit(run(store(left as B.LVal, item)));
				this.statement(body, []);
			},
			update: () => this.emit(...code('this.$position++;', { position })),
		});
	}

	private switch(s: B.SwitchStatement, labels: readonly string[]): void {
		const on = this.site.field('selected', 'any');
		this.set(on, this.value(s.discriminant));
		this.inside('switch', labels, null, (leave) => {
			const bodies = s.cases.map(() => this.block());
			let other = leave;
			s.cases.forEach((c, i) => {
				if (!c.test) {
					other = bodies[i] as Block;
					return;
				}
				const no = this.block();
				const test = expression('this.$on === $test', { on, test: this.value(c.test) });
				this.close({ is: 'if', test, yes: bodies[i] as Block, no });
				this.at = no;
			});
			this.go(other);
			s.cases.forEach((c, i) => {
				this.at = bodies[i] as Block;
				this.list(c.consequent);
				this.go(bodies[i + 1] ?? leave);
			});
		});
	}

	private try(s: B.TryStatement): void {
		this.guarded = true;
		const outer = this.region;
		const after = this.block();
		let last: Region | null = null;
		let saved = '';
		if (s.finalizer) {
			saved = this.site.field('pending', this.site.keepsErrors ? 'any' : 'string');
			last = {
				error: this.block(),
				parent: outer,
				last: { entry: this.block(), after: this.site.field('after', 'number') },
			};
			this.region = last;
		}
		const around = this.region;
		const caught = s.handler ? this.block() : null;
		if (caught) this.region = { error: caught, parent: around, last: null };
		const body = this.block();
		this.enter(body);
		this.list(s.block.body);
		const finish = (): void => {
			if (!this.at.end) this.leave(last ? [last] : [], after);
		};
		finish();
		this.region = around;
		if (caught && s.handler) {
			caught.entry = true;
			this.at = caught;
			const { param } = s.handler;
			if (param && this.site.keepsErrors) {
				this.site.hoist(patternNames(param));
				const error = member(self(), this.site.fields.failure);
				this.emit(run(store(param as B.LVal, error)));
			} else if (param) {
				const field = this.site.field(
					param.type === 'Identifier' ? `${param.name}Message` : 'message',
					'string',
				);
				this.set(field, member(self(), this.site.fields.failure));
				if (!this.site.caught(s.handler, field))
					this.site.refuse(
						param,
						'A catch that takes an error apart, around a yield, has no VBA form: name the error, and read its message',
					);
			}
			this.list(s.handler.body.body);
			finish();
		}
		this.region = outer;
		if (last?.last && s.finalizer) {
			// An error goes on once the `finally` has run.
			const again = this.block();
			again.end = {
				is: 'throw',
				value: expression(this.site.keepsErrors ? 'this.$saved' : 'new Error(this.$saved)', {
					saved,
				}),
			};
			last.error.entry = true;
			this.at = last.error;
			this.set(saved, member(self(), this.site.fields.failure));
			this.set(last.last.after, this.states.numberOf(again));
			this.go(last.last.entry);
			this.at = last.last.entry;
			this.list(s.finalizer.body);
			this.close({ is: 'field', field: last.last.after });
		}
		this.at = after;
	}

	private return(argument: B.Expression | null): void {
		const value = argument && this.value(argument);
		const through = this.lasts(null);
		if (!through.length) {
			if (value && !this.site.result && !isPlace(value)) this.emit(run(value));
			return this.close({ is: 'done', value });
		}
		if (this.site.result) this.set(this.site.fields.returned, value ?? id('undefined'));
		else if (value && !isPlace(value)) this.emit(run(value));
		this.end(through);
	}

	private jump(s: B.BreakStatement | B.ContinueStatement): void {
		const label = s.label?.name;
		const t = [...this.targets]
			.reverse()
			.find((x) =>
				label === undefined
					? x.kind === 'loop' || (s.type === 'BreakStatement' && x.kind === 'switch')
					: x.labels.includes(label),
			);
		const to = s.type === 'BreakStatement' ? t?.leave : t?.again;
		if (!t || !to)
			return this.site.refuse(
				s,
				'This jump has no VBA form: leave the loop with a variable that its test reads',
			);
		this.leave(this.lasts(t.region), to);
	}
}

const fieldOf = (e: B.Expression): string =>
	((e as B.MemberExpression).property as B.Identifier).name;

/** Whether a statement stops in a `yield`, returns, or jumps out of itself. */
function takenApart(s: B.Statement): boolean {
	if (hasYield(s)) return true;
	let out = false;
	const walk = (n: B.Node, loop: boolean, other: boolean, labels: readonly string[]): void => {
		if (n.type === 'ReturnStatement') out = true;
		else if (n.type === 'BreakStatement' || n.type === 'ContinueStatement') {
			const inside = n.label
				? labels.includes(n.label.name)
				: loop || (other && n.type === 'BreakStatement');
			if (!inside) out = true;
		}
		const all = n.type === 'LabeledStatement' ? [...labels, n.label.name] : labels;
		for (const child of childrenOf(n))
			walk(child, loop || isLoop(n), other || n.type === 'SwitchStatement', all);
	};
	walk(s, false, false, []);
	return out;
}

/** The statements directly inside a statement. */
function childrenOf(n: B.Node): B.Node[] {
	switch (n.type) {
		case 'BlockStatement':
			return n.body;
		case 'IfStatement':
			return n.alternate ? [n.consequent, n.alternate] : [n.consequent];
		case 'LabeledStatement':
		case 'WhileStatement':
		case 'DoWhileStatement':
		case 'ForStatement':
		case 'ForOfStatement':
		case 'ForInStatement':
		case 'CatchClause':
			return [n.body];
		case 'SwitchStatement':
			return n.cases.flatMap((c) => c.consequent);
		case 'TryStatement':
			return [n.block, n.handler, n.finalizer].filter((x) => !!x);
		default:
			return [];
	}
}
