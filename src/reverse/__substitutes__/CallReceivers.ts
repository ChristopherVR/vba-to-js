// Functions that get their `this` from the call, and names that arrays and classes both have.
class Hooks {
	readonly list: any[] = [];
	readonly size = 7;
	on(f: any): void {
		this.list.push(f);
	}
	run(x: number): void {
		for (const f of this.list) f.call(this, x);
		for (const f of this.list) f.apply(this, [x + 1]);
	}
}

class Scope {
	readonly vars: any = {};
	constructor(private readonly up: any) {}
	find(name: string): any {
		return name in this.vars ? this : this.up ? this.up.find(name) : null;
	}
}

class Doubles {
	readonly kept: any[] = [];
	push(x: any): number {
		this.kept.push(x * 2);
		return this.kept.length;
	}
	map(f: any): any {
		return this.kept.map(f).join('/');
	}
}

function label(this: any, end: string): string {
	return this.name + end;
}

function fill(to: any): any {
	to.push(1);
	return [to.push(4), to.map((x: number) => x + 1)];
}

const bound = label.bind({ name: 'top' });

export function main(): void {
	const hooks = new Hooks();
	hooks.on(function (this: any, x: number) {
		console.log(x + this.size, this === hooks);
	});
	hooks.on((x: number) => console.log('arrow', x));
	hooks.run(2);
	const pen = { name: 'pen' };
	console.log(label.call(pen, '!'), label.apply({ name: 'ink' }, ['?']), bound('.'));
	console.log(label.call(pen, label.call({ name: '<' }, '>')));

	const outer = new Scope(null);
	outer.vars.a = 1;
	const inner: any = new Scope(outer);
	const read = (scope: any): any => scope.find('a').vars.a;
	console.log(read(inner));
	const doubles = new Doubles();
	console.log(fill(doubles), doubles.kept);

	const joined = [{ v: 1 }].concat({ v: 2 });
	console.log(joined.length, joined);
	const table: any = { twice: (n: number) => n * 2 };
	const key: any = 'twice';
	console.log(table[key](4));
}
