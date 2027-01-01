import { nameOf } from './model';
import { parse, Sheet } from './sheet';
export function main(): void {
	const s = new Sheet()
		.set('A1', 5)
		.set('A2', 7)
		.set('B1', '=A1*2+A2')
		.set('B2', '=SUM(A1:B1,1)')
		.set('C1', '=MAX(A1:B2)-AVG(A1,A2)')
		.set('C2', '=C3')
		.set('C3', '=C2+1')
		.set('D1', '=1/(A1-5)')
		.set('D2', '=D1+1')
		.set('E1', '=FOO(1)')
		.set('E2', '=COUNT(A1:C2)')
		.set('F1', '=-(2+3)*4-1');
	const names = ['A1', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2', 'F1', 'Z9'];
	console.log(names.map((n) => `${n}=${s.get(n)}`).join(' '));
	const before = s.reads;
	s.get('B2');
	console.log(s.reads - before, s.set('A1', 6).get('B2'), s.get('D2'), s.reads > before);
	console.log(JSON.stringify(parse('A1+2*SUM(B1:B2)')), nameOf({ row: 2, col: 3 }));
}
