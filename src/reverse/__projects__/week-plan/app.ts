import { Base, tick } from './repo';
import { Day, type Repo, type Slot } from './types';

const show = ([day, from, to]: Slot): string => `${Day[day]} ${from}-${to}`;
const nameOf = (d: Day): string => Day[d];

class Plan extends Base<Slot> {
	readonly title = 'plan';
	/** The booking beside a place that a slot is in the way of. */
	clash(at: number, slot: Slot): Slot | undefined {
		return [this.items[at - 1], this.items[at]].find(
			(o) => o && o[0] === slot[0] && o[1] < slot[2],
		);
	}
	around(i: number): string {
		const near = [this.items[i - 1], this.items[i + 1]];
		return near.map((s) => (s ? show(s) : 'none')).join(' | ');
	}
	list(): string[] {
		return this.items.map(show);
	}
}

const words = (xs: readonly string[], i: number): string =>
	[xs[i - 1], xs[i], xs[i + 1]].filter(Boolean).join('-');

function table(rows: readonly (readonly string[])[], height: number): string[] {
	const out: string[] = [];
	for (let y = 0; y < height; y++) out.push(rows.map((r) => (r[y] || '').padEnd(3)).join('|'));
	return out;
}

export function main(): void {
	const plan = new Plan();
	const repo: Repo<Slot> = plan;
	repo.add([Day.Mon, 8, 10]);
	repo.add([Day.Tue, 9, 12]);
	console.log(plan.title, repo.size, plan.list(), nameOf(Day.Wed), tick());
	const first: Day = Day.Mon;
	console.log(
		plan.clash(0, [first, 9, 11]),
		plan.clash(2, [Day.Tue, 1, 5]),
		plan.clash(2, [Day.Tue, 10, 11]),
	);
	console.log(plan.around(0), plan.around(1));
	console.log(['a', 'b', 'c'].map((_, i, all) => words(all, i)));
	console.log(table([['a', 'b'], ['c'], []], 2));
}
