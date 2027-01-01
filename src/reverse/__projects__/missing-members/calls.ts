export function calls(): void {
	const u: any = {};
	const w: any = {
		f: () => 5,
		g(x: number) {
			return x + 1;
		},
	};
	const s: any = 'abc';
	const t = (f: () => unknown): string => {
		try {
			return String(f());
		} catch (e) {
			return 'threw';
		}
	};
	console.log(
		t(() => w.f()),
		t(() => w.g(2)),
		t(() => u.f()),
		t(() => u.zed()),
		t(() => w.zed()),
		t(() => s.zed()),
		t(() => s.toUpperCase()),
		t(() => u.zed(1, 2)),
		t(() => u.zed?.()),
		t(() => w.f?.()),
	);
	try {
		u.nope();
		console.log('not here');
	} catch {
		console.log('caught');
	}
	try {
		u.nope2('a');
		console.log('not here');
	} catch {
		console.log('caught');
	}
	const r = (() => {
		try {
			return u.nope3();
		} catch {
			return 'c';
		}
	})();
	console.log(r);
}
