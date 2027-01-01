import { first, note, origin, Unit } from './base';
export const second = note(`middle after ${first}`);
export const units = [origin, new Unit('second')];
export const byName = new Map(units.map((u) => [u.name, u] as const));
export const pick = (name: string) => byName.get(name)?.id ?? -1;
export let calls = 0;
export function called() {
	return ++calls;
}
