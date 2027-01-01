export const log: string[] = [];
export const note = (s: string): string => {
	log.push(s);
	return s;
};
export const first = note('base');
export class Unit {
	static count = 0;
	readonly id = ++Unit.count;
	constructor(readonly name: string) {
		log.push(`unit ${name}`);
	}
}
export const origin = new Unit('origin');
