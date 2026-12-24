// Proxies of an object, whose traps run for each member, and of a function.
function logged(o: Record<string, any>, name: string): Record<string, any> {
	return new Proxy(o, {
		get(target, key) { console.log(name, 'get', String(key)); return target[key as string]; },
		set(target, key, value) {
			if (key === 'locked') return false;
			console.log(name, 'set', String(key), value);
			target[key as string] = value;
			return true;
		},
		has: (target, key) => { console.log('has', String(key)); return key in target; },
		deleteProperty(target, key) { console.log('del', String(key)); return Reflect.deleteProperty(target, key); },
	});
}
function add(a: number, b: number): number { return a + b; }
const upper: ProxyHandler<Record<string, any>> = { get: (t, k, r) => { const v = Reflect.get(t, k, r); return v === undefined ? 'none' : v; } };
export function main(): void {
	const raw: Record<string, any> = { a: 1, b: 2 };
	const p = logged(raw, 'P');
	p.a = 10;
	console.log(p.a + p['b']);
	p.a += 5;
	const k = 'zz';
	p[k] = 'dyn';
	console.log(p[k], raw.zz, 'a' in p, 'q' in p);
	delete p.b;
	console.log(Object.keys(p).join(','));
	try { p.locked = 1; } catch (e) { console.log((e as Error).message); }
	const d = new Proxy(raw, upper);
	console.log(d.a, d.missing);
	const traced = new Proxy(add, { apply(f, _self, args) { console.log('call', args.length); return f(args[0], args[1]) * 2; } });
	console.log(traced(2, 3));
	const keys = new Proxy(raw, { ownKeys: (t) => Object.keys(t).filter((x) => x !== 'zz') });
	console.log(Object.keys(keys).join(','));
}
