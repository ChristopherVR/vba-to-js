type Test = { name: string; run: () => void | Promise<void> };
const tests: Test[] = [];
let suite = '';
export const describe = (n: string, f: () => void): void => {
	const old = suite;
	suite = suite ? `${suite} > ${n}` : n;
	f();
	suite = old;
};
export const it = (name: string, run: Test['run']): void =>
	void tests.push({ name: `${suite}: ${name}`, run });
export class AssertionError extends Error {
	constructor(
		readonly actual: unknown,
		readonly expected: unknown,
	) {
		super(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
		this.name = 'AssertionError';
	}
}
export const expect = <T>(actual: T) => ({
	toBe(e: T): void {
		if (actual !== e) throw new AssertionError(actual, e);
	},
	toEqual(e: unknown): void {
		if (JSON.stringify(actual) !== JSON.stringify(e)) throw new AssertionError(actual, e);
	},
	toThrow(type: new (...a: any[]) => Error): void {
		try {
			(actual as unknown as () => void)();
		} catch (x) {
			if (x instanceof type) return;
			throw new AssertionError((x as Error).name, type.name);
		}
		throw new AssertionError('nothing', type.name);
	},
});
export async function runAll(
	log: (s: string) => void,
): Promise<{ passed: number; failed: number }> {
	const r = { passed: 0, failed: 0 };
	for (const t of tests) {
		try {
			await t.run();
			r.passed++;
			log(`ok   ${t.name}`);
		} catch (e) {
			r.failed++;
			log(`FAIL ${t.name} - ${e instanceof AssertionError ? e.message : String(e)}`);
		}
	}
	return r;
}
