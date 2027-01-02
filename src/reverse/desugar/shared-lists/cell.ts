// Places of a program that can hold the same value: a variable, a field, the items of a list, what
// a function gives. Two of them are one cell once a value goes from one to the other.
import type * as B from '@babel/types';
import type { Binding } from '../steps/bindings';

export class Cell {
	private into: Cell | null = null;
	private rank = 0;
	private itemCell: Cell | null = null;
	private resultCell: Cell | null = null;
	private readonly given: Cell[] = [];
	/** What it is given from a place on, where a rest parameter or `...list` stands. */
	private others: { readonly from: number; readonly item: Cell } | null = null;
	/** The expressions that make the arrays of the cell. */
	readonly made = new Set<B.Node>();
	/** The variables and fields that hold it, and `[]` for an item of a list. */
	readonly holders = new Set<Binding | string>();
	/** Whether TypeScript's own code makes or takes one, which has to be a plain array. */
	private plain = false;
	/** Whether that holds for all that is in it too, at any depth. */
	private plainInside = false;
	/** Whether an object literal makes one, and whether the program asks it for any key. */
	isObject = false;
	isRecord = false;
	/** Whether a text or a number can be in it as well. */
	private mixed = false;
	/** Whether the program changes an array in place. */
	private isChanged = false;

	/** The cell that stands for all that are one. */
	get root(): Cell {
		let at: Cell = this;
		while (at.into) at = at.into;
		return at;
	}

	get isPlain(): boolean {
		return this.root.plain;
	}

	get isMixed(): boolean {
		return this.root.mixed;
	}

	/** Says that it can hold a text or a number. */
	mix(): this {
		this.root.mixed = true;
		return this;
	}

	get changed(): boolean {
		return this.root.isChanged;
	}

	change(): void {
		this.root.isChanged = true;
	}

	/** Arrays that have to stay as they are; with `inside`, those in it too. */
	keep(inside = false): this {
		for (let at: Cell | null = this.root; at && !(at.plain && (!inside || at.plainInside));) {
			at.plain = true;
			if (!inside) break;
			at.plainInside = true;
			at = at.itemCell?.root ?? null;
		}
		return this;
	}

	/** What the items of a list, or the values of a Map or a record, are. */
	get item(): Cell {
		const { root } = this;
		if (!root.itemCell) {
			root.itemCell = new Cell();
			root.itemCell.holders.add('[]');
			if (root.plainInside) root.itemCell.keep(true);
		}
		return root.itemCell.root;
	}

	/** What calling a function that is in the cell gives. */
	get result(): Cell {
		const { root } = this;
		return (root.resultCell ??= new Cell()).root;
	}

	/** What such a function is given at a place. */
	parameter(i: number): Cell {
		const { given, others } = this.root;
		if (others && i >= others.from) return others.item.root;
		while (given.length <= i) given.push(new Cell());
		return (given[i] as Cell).root;
	}

	/** What it is given from a place on: all of that is one cell. */
	parameters(from: number): Cell {
		const { root } = this;
		const item = root.others?.item ?? new Cell();
		const at = Math.min(from, root.others?.from ?? from);
		root.others = { from: at, item };
		for (const g of root.given.splice(at)) item.join(g);
		return item.root;
	}

	/** Makes this cell and another one. */
	join(other: Cell): Cell {
		const work: [Cell, Cell][] = [[this, other]];
		for (let next = work.pop(); next; next = work.pop()) {
			let [a, b] = [next[0].root, next[1].root];
			if (a === b) continue;
			if (a.rank < b.rank) [a, b] = [b, a];
			if (a.rank === b.rank) a.rank++;
			b.into = a;
			for (const m of b.made) a.made.add(m);
			for (const h of b.holders) a.holders.add(h);
			a.isChanged ||= b.isChanged;
			a.isObject ||= b.isObject;
			a.mixed ||= b.mixed;
			a.isRecord ||= b.isRecord;
			const [kept, inside] = [a.plain || b.plain, a.plainInside || b.plainInside];
			if (a.itemCell && b.itemCell) work.push([a.itemCell, b.itemCell]);
			else a.itemCell ??= b.itemCell;
			if (a.resultCell && b.resultCell) work.push([a.resultCell, b.resultCell]);
			else a.resultCell ??= b.resultCell;
			b.given.forEach((g, i) => {
				const own = a.given[i];
				if (own) work.push([own, g]);
				else a.given[i] = g;
			});
			if (b.others) {
				const { from, item } = b.others;
				work.push([a.parameters(from), item]);
			} else if (a.others) a.parameters(a.others.from);
			if (inside) {
				a.plainInside = false;
				a.keep(true);
			} else a.plain = kept;
		}
		return this.root;
	}
}
