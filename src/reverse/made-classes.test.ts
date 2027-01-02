// Classes that a function makes, and classes whose objects get fields under names that only the
// running program knows.
import { describe, expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function printed(source: string): Promise<readonly string[]> {
	const { modules } = reverseModules([{ fileName: 'app.js', source }]);
	const { error, lines } = await runVba(modules, 'app.run');
	expect(error).toBeNull();
	return lines;
}

describe('classes made in functions', () => {
	it('gives each run of the function a class of its own', async () => {
		const lines = await printed(`
			function define(rate) {
				return class Model { constructor(n) { this.n = n; } total() { return this.n * rate; } };
			}
			exports.run = function run() {
				const A = define(2), B = define(3);
				const a = new A(5), b = new B(5);
				console.log(a.total(), b.total(), a instanceof A, a instanceof B, a);
			};`);
		expect(lines).toEqual(['10 15 true false Model { n: 5 }']);
	});

	it('shares the variables that change', async () => {
		const lines = await printed(`
			function counting() {
				let made = 0;
				class Item { constructor() { made += 1; this.id = made; } }
				return { make: () => new Item(), count: () => made };
			}
			exports.run = function run() {
				const c = counting();
				c.make();
				console.log(c.make().id, c.count());
			};`);
		expect(lines).toEqual(['2 2']);
	});

	it('extends a class that the function is given', async () => {
		const lines = await printed(`
			const withLog = (Base, log) => class extends Base {
				run(x) { log.push('run ' + x); return super.run(x); }
			};
			class Job { run(x) { return x * 2; } }
			class Big extends Job { run(x) { return super.run(x) + 100; } }
			exports.run = function run() {
				const log = [];
				const Small = withLog(Job, log), Large = withLog(Big, log);
				console.log(new Small().run(4), new Large().run(1), log);
			};`);
		expect(lines).toEqual(["8 102 [ 'run 4', 'run 1' ]"]);
	});

	it('keeps classes of a function that extend each other apart', async () => {
		const lines = await printed(`
			function shapes(unit) {
				class Shape { constructor(n) { this.n = n; } text() { return this.n + unit; } }
				class Square extends Shape { text() { return 'sq ' + super.text(); } }
				return { Shape, Square };
			}
			exports.run = function run() {
				const a = shapes('cm'), b = shapes('m');
				const s = new a.Square(3);
				console.log(s.text(), new b.Shape(1).text(), s instanceof a.Shape, s instanceof b.Shape, s);
			};`);
		expect(lines).toEqual(['sq 3cm 1m true false Square { n: 3 }']);
	});

	it('makes one in each turn of a loop, and with any number of arguments', async () => {
		const lines = await printed(`
			exports.run = function run() {
				const made = {};
				for (const tag of ['b', 'i'])
					made[tag] = class {
						constructor(...parts) { this.parts = parts; }
						toString() { return tag + this.parts.join(''); }
					};
				console.log(String(new made.b('x', new made.i('y', 'z'))), new made.b() instanceof made.i);
			};`);
		expect(lines).toEqual(['bxiyz false']);
	});

	it('reads fields that only some errors have', async () => {
		const lines = await printed(`
			class NotFound extends Error { constructor(what) { super('none'); this.what = what; } }
			exports.run = function run() {
				for (const made of [new NotFound('cart'), new Error('bad')]) {
					try { throw made; } catch (e) { console.log(e.message, e.what); }
				}
			};`);
		expect(lines).toEqual(['none cart', 'bad undefined']);
	});

	it('tells locals apart that differ only by case', async () => {
		const lines = await printed(`
			exports.run = function run() {
				const K = [1, 2];
				const k = 'x';
				console.log(K.length, k);
			};`);
		expect(lines).toEqual(['2 x']);
	});
});

describe('fields known only when the program runs', () => {
	const Row = `class Row {
		constructor(from) { for (const key of Object.keys(from)) this[key] = from[key]; this.id = 7; }
		set(key, value) { this[key] = value; return this; }
	}`;

	it('lists, reads and tests them', async () => {
		const lines = await printed(`${Row}
			exports.run = function run() {
				const r = new Row({ name: 'Ann', age: 3 }).set('role', 'x').set('age', 4);
				console.log(r, r.role, r.nope, JSON.stringify(r));
				console.log('role' in r, 'nope' in r, Object.keys(r).join());
				for (const key in r) console.log(key, r[key]);
			};`);
		expect(lines).toEqual([
			`Row { name: 'Ann', age: 4, id: 7, role: 'x' } x undefined {"name":"Ann","age":4,"id":7,"role":"x"}`,
			'true false name,age,id,role',
			...['name Ann', 'age 4', 'id 7', 'role x'],
		]);
	});

	it('deletes them and calls functions in them', async () => {
		const lines = await printed(`${Row}
			exports.run = function run() {
				const r = new Row({ twice: (n) => n * 2, gone: 1 });
				delete r.gone;
				console.log(r.twice(4), r.gone, Object.keys(r).length);
			};`);
		expect(lines).toEqual(['8 undefined 2']);
	});
});
