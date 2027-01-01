import { evaluate } from './lib/evaluate';
import { all, chain, map, ok, err, type Result } from './lib/result';
const show = (r: Result<unknown, unknown>): string => (r.ok ? `= ${r.value}` : `! ${r.error}`);
export function main(): void {
	const env = {
		x: 7,
		name: 'Bo',
		yes: true,
		max: (...a: any[]) => Math.max(...a),
		up: (s: any) => String(s).toUpperCase(),
	};
	for (const s of [
		'1 + 2 * 3',
		'(1+2)*3 - -4',
		"x > 5 && yes ? 'big' : 'small'",
		"up('it\\'s ' + name)",
		'max(1, x, 3) % 4',
		'1 +',
		'2 $ 3',
		'nope + 1',
		'(1',
		'x == 7',
		'10 / 4',
	])
		console.log(s.padEnd(32), show(evaluate(s, env)));
	const parse = (t: string): Result<number> =>
		/^-?\d+$/.test(t) ? ok(parseInt(t, 10)) : err('bad ' + t);
	console.log(
		show(map(parse('4'), (n) => n ** 2)),
		show(chain(parse('4'), (n) => (n > 5 ? ok(n) : err('small')))),
		show(chain(parse('z'), (n) => ok(n))),
	);
	console.log(show(all(['1', '2', '3'].map(parse))), show(all(['1', 'b', 'c'].map(parse))));
}
