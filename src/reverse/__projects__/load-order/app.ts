import { log, note } from './base';
import { byName, called, calls, pick, second, units } from './middle';
import { label } from './cycleb';
const third = note(`app after ${second}`);
const table = units.map((u) => `${u.id}:${u.name}`);
const before = called();
class Screen {
	readonly title = third.toUpperCase();
	rows = table.length + byName.size;
	show() {
		return `${this.title} ${this.rows}`;
	}
}
const screen = new Screen();
export function main(): void {
	console.log(log, table, pick('second'), pick('none'));
	called();
	console.log(before, calls, label(3), label(4), screen.show(), new Screen().rows);
}
