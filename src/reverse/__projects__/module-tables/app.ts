import * as rules from './rules';

function passed(all: Record<string, any>, n: number): string {
	return Object.keys(all)
		.sort()
		.filter((name) => typeof all[name] === 'function' && all[name](n))
		.join(' ');
}

export function main(): void {
	console.log(passed(rules, 4), '|', passed(rules, 12), '|', passed(rules, 7));
	const any: any = rules;
	console.log(any.TITLE, any.small(3), any['even'](3), rules.even(2));
}
