// Code a pass writes, as TypeScript text: `code('while ($it.moveNext()) { $body }', { ... })` is
// the statements with each `$name` replaced. Like every built node, they have no lines.
import { parse } from '@babel/parser';
import type * as B from '@babel/types';
import { isNode } from '../rewrite';

type Hole = string | number | B.Node | readonly B.Statement[];
export type Holes = Readonly<Record<string, Hole>>;

const DROPPED = new Set(['loc', 'start', 'end', 'extra', 'errors']);

export const code = (text: string, holes: Holes = {}): B.Statement[] => {
	const { program } = parse(text, {
		sourceType: 'module',
		allowReturnOutsideFunction: true,
		errorRecovery: true,
		plugins: ['typescript'],
	});
	return filled(program.body, holes) as B.Statement[];
};

export const statement = (text: string, holes?: Holes): B.Statement =>
	code(text, holes)[0] as B.Statement;

export const expression = (text: string, holes?: Holes): B.Expression =>
	(statement(`(${text});`, holes) as B.ExpressionStatement).expression;

/** A number, below zero too. */
export const numeral = (value: number): B.Expression =>
	value < 0
		? ({
				type: 'UnaryExpression',
				operator: '-',
				prefix: true,
				argument: numeral(-value),
			} as B.UnaryExpression)
		: ({ type: 'NumericLiteral', value } as B.NumericLiteral);

/** A parsed tree without its lines, the holes filled. What fills one is taken as it is. */
function filled(n: unknown, holes: Holes): unknown {
	if (typeof n !== 'object' || n === null) return n;
	if (Array.isArray(n))
		return n.flatMap((x) => {
			const made = filled(x, holes);
			return Array.isArray(made) ? made : [made];
		});
	const hole = isNode(n) ? holeOf(n, holes) : undefined;
	if (typeof hole === 'number') return numeral(hole);
	if (hole !== undefined && typeof hole !== 'string') return hole;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(n))
		if (!DROPPED.has(key)) out[key] = filled(value, holes);
	if (hole !== undefined) out.name = hole;
	return out;
}

/** What stands for a node: a name, or the statement or the type that is one. */
function holeOf(n: B.Node, holes: Holes): Hole | undefined {
	if (n.type === 'Identifier') return named(n, holes);
	if (n.type === 'ExpressionStatement') {
		const list = named(n.expression, holes);
		return Array.isArray(list) ? list : undefined;
	}
	if (n.type !== 'TSTypeReference') return undefined;
	const type = named(n.typeName, holes);
	return typeof type === 'string' ? undefined : type;
}

function named(n: B.Node, holes: Holes): Hole | undefined {
	if (n.type !== 'Identifier' || !n.name.startsWith('$')) return undefined;
	const value = holes[n.name.slice(1)];
	if (value === undefined) throw new Error(`Nothing for ${n.name}`);
	return value;
}
