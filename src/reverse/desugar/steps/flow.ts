// Where the states of a generator lead: the blocks written so far, the `try` around them, and what
// a jump runs on its way out.
import type * as B from '@babel/types';
import { member, run, self, store } from '../rewrite';
import { Block, States, type End } from './blocks';
import type { Delegates } from './consumers';
import { isYield, ownNodes, type Protocol } from './model';

/** What the machine needs of the class it is written in. */
export interface MachineSite {
	readonly names: Protocol;
	readonly fields: {
		readonly failure: string;
		readonly closing: string;
		readonly failing: string;
		readonly returned: string;
	};
	readonly sends: boolean;
	readonly fails: boolean;
	readonly finishes: boolean;
	readonly result: boolean;
	delegate(y: B.YieldExpression): Delegates | undefined;
	/** A field of the class, with a name like `base`. */
	field(base: string, type: 'any' | 'number' | 'string' | 'list'): string;
	/** Makes the names a statement declares fields. */
	hoist(ids: readonly B.Identifier[]): void;
	/** The variable of a `catch` is a field: the message of the error. */
	caught(clause: B.CatchClause, field: string): boolean;
	/** Whether an expression is an array (rather than a string, a Map or a Set). */
	isList(e: B.Expression): boolean;
	/** Whether an expression is a variable that nothing gives another value, or a global. */
	fixed(e: B.Expression): boolean;
	/** Whether reading an expression again gives the array it gave first, as it is by then. */
	live(e: B.Expression): boolean;
	/** Whether an expression can give an array, which VBA would copy into another variable. */
	mayBeList(e: B.Expression): boolean;
	/** Whether an error is kept as it was thrown, not as its message. */
	readonly keepsErrors: boolean;
	refuse(at: B.Node, message: string): void;
}

/** A `try` around what runs. */
export interface Region {
	readonly error: Block;
	readonly parent: Region | null;
	/** Of a `finally`: where it starts, and the field with the state that follows it. */
	readonly last: { readonly entry: Block; readonly after: string } | null;
}

export interface Target {
	readonly labels: readonly string[];
	readonly kind: 'loop' | 'switch' | 'block';
	readonly leave: Block;
	readonly again: Block | null;
	readonly region: Region | null;
}

export abstract class Flow {
	readonly states = new States();
	readonly blocks: Block[] = [];
	readonly start: Block;
	/** The blocks after a `yield` that `return()` and `throw()` have something to do in. */
	readonly closers: Block[] = [];
	readonly catchers: Block[] = [];
	guarded = false;
	usesSent = false;
	protected at: Block;
	protected region: Region | null = null;
	protected readonly targets: Target[] = [];
	/** Where `return` ends up once each `finally` has run, and what leaves a region early. */
	protected finished: Block | null = null;
	protected readonly leaving = new Map<Region, Block>();

	constructor(protected readonly site: MachineSite) {
		this.at = this.start = this.block();
	}

	protected block(region: Region | null = this.region): Block {
		const b = new Block(region?.error ?? null);
		this.blocks.push(b);
		return b;
	}

	protected close(end: End): void {
		this.at.end ??= end;
	}

	protected go(to: Block): void {
		this.close({ is: 'goto', to });
	}

	/** Goes on in a block. */
	protected enter(b: Block): void {
		this.go(b);
		this.at = b;
	}

	protected emit(...list: B.Statement[]): void {
		if (!this.at.end) this.at.body.push(...list);
	}

	protected set(field: string, value: B.Expression): void {
		this.emit(run(store(member(self(), field), value)));
	}

	/** Goes to a block through each `finally` on the way. */
	protected leave(through: readonly Region[], to: Block): void {
		const [first, ...rest] = through;
		if (!first?.last) return this.go(to);
		let next = to;
		if (rest.length) {
			next = this.block(first.parent);
			const here = this.at;
			this.at = next;
			this.leave(rest, to);
			this.at = here;
		}
		this.set(first.last.after, this.states.numberOf(next));
		this.go(first.last.entry);
	}

	/** Each `finally` between here and a region, innermost first. */
	protected lasts(to: Region | null): Region[] {
		const out: Region[] = [];
		for (let r = this.region; r && r !== to; r = r.parent) if (r.last) out.push(r);
		return out;
	}

	/** Ends the generator, with the value kept in a field. */
	protected end(through: readonly Region[]): void {
		if (!this.finished) {
			this.finished = this.block(null);
			this.finished.end = {
				is: 'done',
				value: this.site.result ? member(self(), this.site.fields.returned) : null,
			};
		}
		this.leave(through, this.finished);
	}
}

export const hasYield = (e: B.Node): boolean => ownNodes(e, isYield).length > 0;

/** An expression whose evaluation does nothing. */
export const isPlace = (e: B.Expression): boolean =>
	/Literal$/.test(e.type) ||
	e.type === 'Identifier' ||
	(e.type === 'MemberExpression' && !e.computed && e.object.type === 'ThisExpression');
