// A list of an object that two places hold, one of them a field that may be undefined.
type Row = { n: number; kids: number[] };
const state = { rows: [] as Row[], current: undefined as Row | undefined };

function open(n: number): void {
	const row = { n, kids: [] as number[] };
	state.rows.push(row);
	state.current = row;
}

function add(kid: number): void {
	state.current?.kids.push(kid);
}

export function main(): void {
	add(0);
	open(1);
	add(5);
	add(6);
	open(2);
	add(7);
	state.rows[0]!.n = 10;
	console.log(JSON.stringify(state.rows), state.current === state.rows[1]);
	console.log(
		state.current?.kids.length,
		state.rows.map((r) => r.kids.join('+')),
	);
}
