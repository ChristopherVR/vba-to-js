// BigInt arithmetic.
function fact(n: bigint): bigint {
	return n <= 1n ? 1n : n * fact(n - 1n);
}
export function main(): void {
	const big = 9007199254740993n;
	let t = 10n;
	t += 5n;
	t *= 2n;
	t /= 4n;
	console.log(`${big + 1n} ${t} ${fact(20n)}`);
	console.log(big, -t, 7n / 2n, -7n / 2n, -7n % 3n, 2n ** 64n, 1n << 40n);
	console.log(BigInt('123456789012345678901234567') + BigInt(1), Number(t) + 0.5, typeof t);
	console.log(
		big > 5n,
		big === 9007199254740993n,
		String(big),
		big.toString(),
		(12345678901234567890123n / 3n).toString(),
	);
	t++;
	const xs: bigint[] = [1n, 2n, 3n];
	let sum = 0n;
	for (const x of xs) sum += x;
	console.log(sum, t);
	console.log((99999999999999999999999999n / 100000000000000000000000000n).toString());
}
