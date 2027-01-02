/** An enum named like a function of VBA. */
export enum Day {
	Mon = 1,
	Tue,
	Wed,
}
export type Slot = readonly [day: Day, from: number, to: number];

/** An interface named like the file of the class that implements it. */
export interface Repo<T> {
	add(x: T): number;
	readonly size: number;
}
