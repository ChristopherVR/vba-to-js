// BigInts and the text of numbers as VBA works them out, against JavaScript.
import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

async function printed(body: string): Promise<readonly string[]> {
	const { modules, diagnostics } = reverseModules([{ fileName: 'Cases.ts', source: body }]);
	expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
	const { lines, error } = await runVba(modules, 'Cases.main');
	expect(error).toBeNull();
	return lines;
}

const VALUES: readonly bigint[] = [
	0n,
	-1n,
	7n,
	-255n,
	(1n << 24n) - 1n,
	-(1n << 48n),
	10n ** 28n - 1n,
	10n ** 28n,
	-(2n ** 96n),
	2n ** 128n + 1n,
	// (53 bits end where a limb does, so the next one decides how it is rounded.)
	-190090990000409997537166254127160807310603591251450814005248n,
];

it('works out BigInts of any size', async () => {
	const results = (a: bigint, b: bigint): string =>
		[
			...[a + b, a - b, a * b, a & b, a | b, a ^ b, ~a, a << 30n, a >> 30n],
			...(b === 0n ? [] : [a / b, a % b]),
			...[BigInt.asIntN(40, a), BigInt.asUintN(40, a)],
			...[a < b, a === b, a.toString(36), JSON.stringify(Number(a))],
		].join(' ');
	const pairs = VALUES.flatMap((a) => VALUES.map((b) => [a, b] as const));
	const lines = await printed(`function pair(a: bigint, b: bigint): void {
	let out = [a + b, a - b, a * b, a & b, a | b, a ^ b, ~a, a << 30n, a >> 30n].join(' ');
	if (b !== 0n) out += ' ' + [a / b, a % b].join(' ');
	out += ' ' + [BigInt.asIntN(40, a), BigInt.asUintN(40, a)].join(' ');
	console.log(out, a < b, a === b, a.toString(36), JSON.stringify(Number(a)));
}
export function main(): void {
${pairs.map(([a, b]) => `\tpair(BigInt('${a}'), BigInt('${b}'));`).join('\n')}
}
`);
	expect(lines).toEqual(pairs.map(([a, b]) => results(a, b)));
});

it('writes numbers in JSON as JavaScript does', async () => {
	const numbers = [
		...[0.1 + 0.2, 1 / 3, 1e21, 1e-7, 0.000001, 123456789012345680000, 2 ** 53, 2 ** 70, 1e23],
		...[
			5e-324,
			2.2250738585072014e-308,
			1.7976931348623157e308,
			4.35,
			0.1 + 0.7,
			1.0000000000000002,
		],
		// Halfway between two texts of 16 digits.
		...[848585714285714.25, 1990885714285714.25],
	];
	const lines = await printed(`function text(s: string): void {
	const x = JSON.parse(s);
	console.log(JSON.stringify([x, -x]), JSON.parse(JSON.stringify(x)) === x);
}
export function main(): void {
${numbers.map((x) => `\ttext('${x}');`).join('\n')}
}
`);
	expect(lines).toEqual(numbers.map((x) => `${JSON.stringify([x, -x])} true`));
});
