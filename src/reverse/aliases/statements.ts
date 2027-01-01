// Follows statements, with what is known where the ways through them part and meet.
import type * as B from '@babel/types';
import { find, run as statementOf, type Made } from '../desugar/rewrite';
import { patternNames } from '../desugar/steps/bindings';
import { STEPS, plain, type Jumps, type Site, type State } from './events';
import { NOTHING, type Value } from './heap';
import { CallFlow } from './calls';

/** What statements do to arrays. */
export abstract class StatementFlow extends CallFlow {
	protected body(fn: B.Function): void {
		if (fn.body.type === 'BlockStatement') return this.list(fn.body.body);
		const at = this.site;
		if (this.direct || at)
			this.site = this.direct
				? { statement: fn.body, list: null, owner: fn, key: 'body', part: null }
				: at;
		const value = this.eval(fn.body);
		this.settle();
		this.site = at;
		this.leave(value);
	}

	protected leave(value: Value): void {
		this.frames.at(-1)?.returns.push({ state: this.s, value });
		this.dead = true;
	}

	protected list(body: B.Statement[]): void {
		const before = new Set(this.s.cells.keys());
		for (const s of [...body]) {
			if (this.dead) break;
			this.statement(s, { statement: s, list: body, owner: s, key: '', part: null });
		}
		if (this.dead) return;
		// The variables of a block end with it; what a closure keeps lives on.
		for (const cell of [...this.s.cells.keys()]) {
			const b = this.model.bindingOf(cell);
			if (before.has(cell) || !b || b.node.type !== 'VariableDeclarator') continue;
			const inside = body.some(
				(x) =>
					x.type === 'VariableDeclaration' &&
					x.declarations.includes(b.node as B.VariableDeclarator),
			);
			if (inside && this.frames.at(-1)?.fn !== this.root) this.s.drop(cell);
			else if (inside && b.fn === this.root && !this.isTop(body) && !this.model.isCaptured(b))
				this.s.drop(cell);
		}
	}

	protected isTop(body: readonly B.Statement[]): boolean {
		const { root } = this;
		return root.type === 'Program'
			? root.body === body
			: root.body.type === 'BlockStatement' && root.body.body === body;
	}

	/** A statement that is alone in `owner[key]`. */
	protected single(s: B.Node | null | undefined, owner: B.Node, key: string): void {
		if (!s || this.dead) return;
		if (s.type === 'BlockStatement') this.list(s.body);
		else this.statement(s, { statement: s, list: null, owner, key, part: null });
	}

	/** Runs `run` with the site a change in it belongs to, then finds what repairs it. */
	protected within(site: Site, run: () => void): void {
		const at = this.site;
		if (this.direct) this.site = site;
		run();
		if (this.direct) this.settle();
		this.s.told.clear();
		this.site = at;
	}

	protected test(e: B.Node, site: Site, part: string): Value {
		let v = NOTHING;
		this.within({ ...site, part }, () => (v = this.eval(e)));
		return v;
	}

	protected statement(s: B.Node, site: Site): void {
		if (++this.steps > STEPS) return;
		switch (s.type) {
			case 'ExpressionStatement':
				return this.within(site, () => void this.eval(s.expression));
			case 'VariableDeclaration':
				return this.within(site, () => {
					for (const d of s.declarations) {
						this.declare(d.id, d.init ? this.eval(d.init) : NOTHING, d.init);
						if (d.init) this.linked(d.id, d.init);
					}
				});
			case 'ReturnStatement': {
				const v = s.argument ? this.test(s.argument, site, 'argument') : NOTHING;
				return this.leave(v);
			}
			case 'ThrowStatement':
				this.test(s.argument, site, 'argument');
				this.dead = true;
				return;
			case 'BlockStatement':
				return this.list(s.body);
			case 'IfStatement': {
				if (this.storedBack(s)) return;
				this.test(s.test, site, 'test');
				const then = (): void => {
					this.narrow(s.test, true);
					this.single(s.consequent, s, 'consequent');
				};
				const other = (): void => {
					this.narrow(s.test, false);
					this.single(s.alternate, s, 'alternate');
				};
				const truth = this.truth(s.test);
				return this.branches(truth === null ? [then, other] : truth ? [then] : [other]);
			}
			case 'SwitchStatement': {
				this.test(s.discriminant, site, 'discriminant');
				const jump: Jumps = { label: null, loop: false, breaks: [], continues: [] };
				this.jumps.push(jump);
				const start = this.s.clone();
				for (const c of s.cases) {
					// A case is reached from the switch, or from the one before it.
					if (this.dead) this.s = start.clone();
					else this.s = this.join(this.s, start.clone());
					this.dead = false;
					this.list(c.consequent);
				}
				if (!s.cases.some((c) => !c.test)) jump.breaks.push(start);
				this.jumps.pop();
				return this.meet(jump.breaks);
			}
			case 'LabeledStatement': {
				const jump: Jumps = { label: s.label.name, loop: false, breaks: [], continues: [] };
				this.jumps.push(jump);
				this.single(s.body, s, 'body');
				this.jumps.pop();
				return this.meet(jump.breaks);
			}
			case 'BreakStatement':
			case 'ContinueStatement': {
				const to = s.label?.name;
				const isBreak = s.type === 'BreakStatement';
				const fits = (j: Jumps): boolean =>
					to ? j.label === to : isBreak ? j.label === null : j.loop;
				const at = this.jumps.map(fits).lastIndexOf(true);
				const jump = this.jumps[at];
				if (jump) {
					// `continue label` goes on with the loop that the label names.
					const loop = to && !isBreak ? this.jumps[at + 1] : jump;
					(isBreak ? jump.breaks : (loop ?? jump).continues).push(this.s);
				}
				this.dead = true;
				return;
			}
			case 'TryStatement': {
				const start = this.s.clone();
				this.list(s.block.body);
				const after = this.dead ? null : this.s;
				if (s.handler) {
					this.s = after ? this.join(start, after.clone()) : start;
					this.dead = false;
					this.list(s.handler.body.body);
					if (after) this.meet([after]);
				}
				if (s.finalizer) {
					const wasDead = this.dead;
					this.dead = false;
					this.list(s.finalizer.body);
					this.dead ||= wasDead;
				}
				return;
			}
			case 'WhileStatement':
				return this.loop(s, () => void this.test(s.test, site, 'test'), s.body);
			case 'DoWhileStatement':
				return this.loop(s, null, s.body, () => void this.test(s.test, site, 'loop'));
			case 'ForStatement': {
				if (s.init)
					this.statement(s.init.type === 'VariableDeclaration' ? s.init : statementOf(s.init), {
						...site,
						part: 'loop',
					});
				return this.loop(
					s,
					s.test ? () => void this.test(s.test as B.Node, site, 'loop') : null,
					s.body,
					s.update ? () => void this.test(s.update as B.Node, site, 'loop') : undefined,
				);
			}
			case 'ForOfStatement':
				return this.each(s, site);
			case 'ForInStatement':
				this.test(s.right, site, 'right');
				return this.loop(s, () => this.assignTo(s.left, NOTHING, null), s.body);
			case 'ExportNamedDeclaration':
			case 'ExportDefaultDeclaration':
				if (s.declaration) this.statement(s.declaration, site);
				return;
			default:
		}
	}

	/** `if (!ownL) l = l2`: the parameter has seen what was done to the array it still shares. */
	private storedBack(s: B.IfStatement & Made): boolean {
		if (!s.storesBack) return false;
		const [e] = find(
			s.consequent,
			(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression',
		);
		const [to, from] = e
			? [this.cellOf(e.left as B.Identifier), this.cellOf(e.right as B.Identifier)]
			: [];
		if (to && from) this.s.show(to, from);
		return true;
	}

	protected loop(
		s: B.Node,
		head: (() => void) | null,
		body: B.Node,
		update?: () => void,
		labels: string | null = null,
	): void {
		let seen = '';
		let out: State[] = [];
		for (let pass = 0; pass < 5 && this.steps < STEPS; pass++) {
			const start = this.s.clone();
			const signature = start.signature();
			if (signature === seen) break;
			seen = signature;
			const jump: Jumps = { label: labels, loop: true, breaks: [], continues: [] };
			this.jumps.push(jump);
			head?.();
			out = head ? [this.s.clone()] : [];
			this.single(body, s, 'body');
			this.meet(jump.continues);
			if (!this.dead) update?.();
			this.jumps.pop();
			out.push(...jump.breaks);
			if (!this.dead) {
				this.ended(s);
				if (!head) out.push(this.s.clone());
				this.s = this.join(start, this.s);
			} else this.s = start;
			this.dead = false;
		}
		this.dead = true;
		this.meet(out);
	}

	/** One turn of a loop is over: the item it was at is any item from here on. */
	protected ended(loop: B.Node): void {
		const step = `e:${this.idOf(loop)}`;
		for (const node of [...this.s.items.keys()]) this.s.blur(node, (x) => x === step);
	}

	protected each(s: B.ForOfStatement, site: Site): void {
		const right = plain(s.right);
		let over = right;
		let how: 'items' | 'entries' | 'values' = 'items';
		if (right.type === 'CallExpression' && right.callee.type === 'MemberExpression') {
			const { property, object } = right.callee;
			const name = property.type === 'Identifier' ? property.name : '';
			const kind = this.model.kind(object);
			if (
				(name === 'values' || name === 'entries') &&
				!right.arguments.length &&
				kind !== 'object'
			) {
				over = plain(object);
				how = name;
			}
			// `Object.entries(o)`
			const [of] = right.arguments;
			if ((name === 'values' || name === 'entries') && of && this.model.isLibrary(object)) {
				over = plain(of);
				how = name;
			}
		}
		const value = this.test(over, site, 'right');
		const kind = this.model.kind(over);
		const pairs = how === 'entries' || (how === 'items' && kind === 'map');
		const left = s.left.type === 'VariableDeclaration' ? s.left.declarations[0]?.id : s.left;
		this.loop(
			s,
			() => {
				const pattern = pairs && left?.type === 'ArrayPattern' ? left.elements : null;
				const [key] = pattern ?? [];
				if (key) this.assignTo(key, NOTHING, null);
				const counted = pattern && key?.type === 'Identifier' ? this.model.binding(key) : undefined;
				const step = counted ? `x:${this.model.cell(counted)};` : `e:${this.idOf(s)}`;
				if (!counted) this.paths.item(step, s);
				if (kind === 'set' || (pairs && !pattern)) {
					if (left) this.assignTo(left, this.items(value), null);
					return;
				}
				const item = this.read(value, step, null);
				const target = pattern ? pattern[1] : left;
				if (!target) return;
				this.assignTo(target, item, null);
				const [node, ...more] = value;
				const cell = target.type === 'Identifier' ? this.cellOf(target) : null;
				if (cell && node && !more.length) this.s.link(cell, { node, step });
			},
			s.body,
		);
		if (s.left.type === 'VariableDeclaration')
			for (const id of patternNames(s.left.declarations[0]?.id as B.Node)) this.end(id);
	}
}
