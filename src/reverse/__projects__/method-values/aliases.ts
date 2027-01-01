const { stringify } = JSON;
const now = Math.round;
export function aliases(): void {
	const log = console.log;
	log('x', 1);
	log(stringify({ a: 1 }));
	console.log(now(2.6));
	const p = parseInt;
	console.log(p('12px', 10));
}
