// The values of enums. A VBA Enum holds whole numbers of a Long, written with constants: a member
// with another value (`Rate.Low = 0.5`, a text) makes the enum one public constant per member, whose
// values are written out here, and so is a value that no VBA constant can compute (`'abc'.length`).
import type * as B from '@babel/types';
import { bareOf, constantOf, text } from './constant-folding';
import type { Project } from './files';
import { find } from './rewrite';

type Value = string | number;
type Values = ReadonlyMap<string, ReadonlyMap<string, Value>>;

/** What VBA computes in a constant of an Enum as TypeScript does. */
const COMPUTED = new Set(['|', '&', '^', '<<', '>>', '+', '-', '*']);

export const memberName = (m: B.TSEnumMember): string =>
	m.id.type === 'Identifier' ? m.id.name : m.id.value;

const isLong = (v: Value): boolean =>
	typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 2 ** 31;

function compute(op: string, a: number, b: number): number | null {
	switch (op) {
		case '+':
			return a + b;
		case '-':
			return a - b;
		case '*':
			return a * b;
		case '/':
			return a / b;
		case '%':
			return a % b;
		case '**':
			return a ** b;
		case '|':
			return a | b;
		case '&':
			return a & b;
		case '^':
			return a ^ b;
		case '<<':
			return a << b;
		case '>>':
			return a >> b;
		case '>>>':
			return a >>> b;
		default:
			return null;
	}
}

/** The value of an initializer, or null when only the running program knows it. */
function valueOf(at: B.Node, own: ReadonlyMap<string, Value>, all: Values): Value | null {
	const e = bareOf(at);
	const literal = constantOf(e);
	if (literal?.type === 'StringLiteral' || literal?.type === 'NumericLiteral') return literal.value;
	const value = (n: B.Node): Value | null => valueOf(n, own, all);
	switch (e.type) {
		case 'Identifier':
			return own.get(e.name) ?? null;
		case 'MemberExpression': {
			const { object: o, property: p } = e;
			const key = e.computed ? value(p) : p.type === 'Identifier' ? p.name : null;
			const found = o.type === 'Identifier' ? all.get(o.name)?.get(String(key)) : undefined;
			if (found !== undefined) return found;
			const of = key === 'length' ? value(o) : null;
			return typeof of === 'string' ? of.length : null;
		}
		case 'UnaryExpression': {
			const v = value(e.argument);
			if (typeof v !== 'number') return null;
			return e.operator === '-' ? -v : e.operator === '~' ? ~v : e.operator === '+' ? v : null;
		}
		case 'BinaryExpression': {
			const [a, b] = [value(e.left), value(e.right)];
			if (a === null || b === null) return null;
			if (typeof a === 'number' && typeof b === 'number') return compute(e.operator, a, b);
			return e.operator === '+' ? `${a}${b}` : null;
		}
		case 'TemplateLiteral': {
			const parts = e.expressions.map(value);
			if (parts.includes(null)) return null;
			return e.quasis.map((q, i) => `${q.value.cooked ?? ''}${parts[i] ?? ''}`).join('');
		}
		default:
			return null;
	}
}

/** Whether VBA can compute an initializer itself. */
function isPlain(at: B.Node): boolean {
	switch (at.type) {
		case 'NumericLiteral':
		case 'Identifier':
			return true;
		case 'MemberExpression':
			return !at.computed && at.object.type === 'Identifier' && !isLength(at.property);
		case 'ParenthesizedExpression':
			return isPlain(at.expression);
		case 'UnaryExpression':
			return isPlain(at.argument);
		case 'BinaryExpression':
			return COMPUTED.has(at.operator) && isPlain(at.left) && isPlain(at.right);
		default:
			return false;
	}
}

const isLength = (p: B.Node): boolean => p.type === 'Identifier' && p.name === 'length';

function literal(v: Value, at: B.Node | null | undefined): B.Expression {
	const loc = at?.loc ?? null;
	if (typeof v === 'string') return Object.assign(text(v), { loc });
	const number = { type: 'NumericLiteral', value: Math.abs(v), loc } as B.NumericLiteral;
	if (v >= 0) return number;
	return {
		type: 'UnaryExpression',
		operator: '-',
		prefix: true,
		argument: number,
		loc,
	} as B.Expression;
}

/** The value a member is given by a literal, or null. */
function given(m: B.TSEnumMember): Value | null {
	const e = m.initializer;
	if (e?.type === 'StringLiteral' || e?.type === 'NumericLiteral') return e.value;
	if (e?.type !== 'UnaryExpression' || e.argument.type !== 'NumericLiteral') return null;
	return e.operator === '-' ? -e.argument.value : null;
}

/** What the members hold when the enum is one constant per member, or null for an Enum of VBA. */
export function constantKind(e: B.TSEnumDeclaration): 'text' | 'number' | 'mixed' | null {
	const values = e.members.map(given);
	if (!values.some((v) => v !== null && !isLong(v))) return null;
	const texts = values.filter((v) => typeof v === 'string').length;
	return texts === values.length ? 'text' : texts ? 'mixed' : 'number';
}

/** Writes out the values that VBA cannot compute, and all those of an enum of constants. */
export function enumValues(project: Project): void {
	const all = new Map<string, Map<string, Value>>();
	const isEnum = (n: B.Node): n is B.TSEnumDeclaration => n.type === 'TSEnumDeclaration';
	for (const { program } of project.files)
		for (const e of find(program, isEnum)) {
			const own = new Map<string, Value>();
			// (An enum can be declared in parts.)
			const known = all.get(e.id.name) ?? new Map<string, Value>();
			all.set(e.id.name, known);
			let next: number | null = 0;
			for (const m of e.members) {
				const v: Value | null = m.initializer ? valueOf(m.initializer, own, all) : next;
				if (v !== null) {
					own.set(memberName(m), v);
					known.set(memberName(m), v);
				}
				next = typeof v === 'number' ? v + 1 : null;
			}
			const values = e.members.map((m) => own.get(memberName(m)));
			const isConstants = values.some((v) => v !== undefined && !isLong(v));
			for (const [i, m] of e.members.entries()) {
				const v = values[i];
				if (v === undefined || given(m) !== null) continue;
				if (isConstants || (m.initializer && !isPlain(m.initializer)))
					m.initializer = literal(v, m.initializer ?? m);
			}
		}
}
