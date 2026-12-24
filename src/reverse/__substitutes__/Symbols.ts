// Symbols as keys and values: what lists the keys of an object leaves them out.
const KEY = Symbol('key');
const OTHER = Symbol('key');
function kind(x: unknown): string { return typeof x === 'symbol' ? 'sym' : typeof x; }
export function main(): void {
	const bag: Record<string | symbol, any> = { name: 'n', [KEY]: 5 };
	bag[OTHER] = 6;
	console.log(bag[KEY], bag[OTHER], bag.name);
	console.log((KEY as symbol) === OTHER, KEY === KEY, Symbol.for('a') === Symbol.for('a'));
	console.log(KEY.toString(), KEY.description, String(OTHER), Symbol().description);
	console.log(Object.keys(bag).join(','), Object.values(bag).length, Object.entries(bag).length);
	for (const k in bag) console.log('k', k);
	console.log(JSON.stringify(bag), typeof KEY, kind(KEY), kind('Symbol(x)'), kind(3));
	console.log(Symbol.keyFor(Symbol.for('app')), Symbol.keyFor(KEY));
	console.log(KEY in bag, Object.getOwnPropertySymbols(bag).length);
	const states = { on: Symbol('on'), off: Symbol('off') };
	let s = states.on;
	switch (s) { case states.off: console.log('off'); break; case states.on: console.log('on'); break; }
}
