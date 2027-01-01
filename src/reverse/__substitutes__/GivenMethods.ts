// Object literals whose methods are functions that were given: `{ test, message }` of a type with a method.
interface Rule<T> {
	test(value: T): boolean;
	message: string;
}

class Validator<T> {
	constructor(private readonly rules: readonly Rule<T>[] = []) {}

	must(test: (value: T) => boolean, message: string): Validator<T> {
		return new Validator([...this.rules, { test, message }]);
	}

	errors(value: T): string[] {
		return this.rules.filter((r) => !r.test(value)).map((r) => r.message);
	}
}

interface Job {
	run(n: number): number;
	name: string;
}

const twice =
	(f: (n: number) => number) =>
	(n: number): number =>
		f(f(n));
const triple = (n: number): number => n * 3;
const makeJob = (k: number): Job => ({ run: twice((n) => n + k), name: `add ${k}` });

export function main(): void {
	const v = new Validator<string>()
		.must((s) => s.length > 2, 'short')
		.must((s) => /\d/.test(s), 'no digit');
	for (const s of ['a', 'abc', 'abc1']) console.log(s, v.errors(s).join('+') || 'fine');
	const jobs: Job[] = [makeJob(5), { run: triple, name: 'triple' }];
	console.log(jobs.map((j) => `${j.name}: ${j.run(2)}`).join(', '), jobs[1]);
	const renamed: Job = { ...jobs[0]!, name: 'again' };
	console.log(renamed.run(1), renamed.name);
}
