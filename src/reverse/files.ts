import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';

// Recover file syntax from the current helper operands. Only closed sets of
// literal tokens can become keywords, even in edited TypeScript.
export function fileText(
	x: ExpressionWriter,
	e: B.CallExpression,
	method: string,
	args: B.Expression[],
	print: (items: B.Expression[]) => string,
): string {
	const bad = () => x.unsupported(e, 'Unrecognised VbaFiles arguments').text;
	const [first, second, third, fourth, fifth, sixth] = args;
	const text = (a: B.Expression) => x.text(a);
	const channel = (v: B.Expression) => '#' + text(v);
	const word = (a: B.Expression | undefined, words: readonly string[]) =>
		a?.type === 'NullLiteral'
			? ''
			: a?.type === 'StringLiteral' && words.includes(a.value)
				? a.value
				: undefined;
	if (method === 'Close') return args.length ? 'Close ' + args.map(channel).join(', ') : 'Close';
	if (!first) return bad();
	if (method === 'Open' && fifth && args.length <= 6) {
		const mode = word(second, ['Input', 'Output', 'Random', 'Append', 'Binary']);
		const access = word(third, ['Read', 'Write', 'ReadWrite']);
		const lock = word(fourth, ['Shared', 'LockRead', 'LockWrite', 'LockReadWrite']);
		if (mode === undefined || access === undefined || lock === undefined) return bad();
		const words = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2');
		return (
			'Open ' +
			text(first) +
			(mode ? ' For ' + mode : '') +
			(access ? ' Access ' + words(access) : '') +
			(lock ? ' ' + words(lock) : '') +
			' As ' +
			channel(fifth) +
			(sixth ? ' Len = ' + text(sixth) : '')
		);
	}
	const n = channel(first);
	switch (method) {
		case 'Print':
			return 'Print ' + n + ',' + print(args.slice(1)).slice('Debug.Print'.length);
		case 'Write': {
			const ending = word(second, [',', ';']);
			if (ending === undefined) return bad();
			return (
				'Write ' +
				n +
				',' +
				(args.length > 2 ? ' ' + args.slice(2).map(text).join(', ') : '') +
				ending
			);
		}
		case 'Seek':
		case 'Width':
		case 'LineInput':
			return second && args.length === 2
				? (method === 'LineInput' ? 'Line Input' : method) + ' ' + n + ', ' + text(second)
				: bad();
		case 'Lock':
		case 'Unlock': {
			const statement = method + ' ' + n;
			if (args.length === 1) return statement;
			if (!second || args.length > 3) return bad();
			const range = (v: B.Expression) =>
				v.type !== 'ArrowFunctionExpression'
					? text(v)
					: // Earlier translations wrote the bounds as functions.
						!v.async && !v.params.length && v.body.type !== 'BlockStatement'
						? text(v.body)
						: undefined;
			const from =
				third && second.type === 'Identifier' && second.name === 'undefined' ? '' : range(second);
			const to = third ? range(third) : '';
			if (from === undefined || to === undefined) return bad();
			return statement + ', ' + from + (to ? (from ? ' To ' : 'To ') + to : '');
		}
		case 'Name':
			return second && args.length === 2 ? 'Name ' + text(first) + ' As ' + text(second) : bad();
		case 'Input': {
			const fields: string[] = [];
			for (const item of args.slice(1)) {
				if (
					item.type !== 'ArrayExpression' ||
					!item.elements[0] ||
					item.elements[0].type === 'SpreadElement'
				)
					return bad();
				fields.push(text(item.elements[0]));
			}
			return fields.length ? 'Input ' + n + ', ' + fields.join(', ') : bad();
		}
		case 'Get':
		case 'Put':
			if (!second || !third || !fourth || args.length > 5) return bad();
			return (
				method +
				' ' +
				n +
				', ' +
				(second.type === 'Identifier' && second.name === 'undefined' ? '' : text(second)) +
				', ' +
				text(third)
			);
		default:
			return bad();
	}
}
