// A function of plain JavaScript of which every result is a comparison, `const isBig = (x) => x > 9`,
// gives a Boolean. What counts with it then knows, as True is 1 there and -1 in VBA.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type Project } from './files';
import { find, isFunction, typed } from './rewrite';
import { keyword } from './support-call';

type Fn = B.FunctionDeclaration | B.FunctionExpression | B.ArrowFunctionExpression;

const COMPARES = /^(?:[=!]==?|[<>]=?|in|instanceof)$/;

/** The functions that a file gives a name once, by that name. */
function namedFunctions(program: B.Program): Map<string, Fn> {
	const out = new Map<string, Fn>();
	for (const s of program.body) {
		const d = declared(s);
		if (d.type === 'FunctionDeclaration' && d.id) out.set(d.id.name, d);
		if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue;
		for (const v of d.declarations)
			if (v.id.type === 'Identifier' && v.init && isFunction(v.init))
				out.set(v.id.name, v.init as Fn);
	}
	for (const n of find(
		program,
		(n): n is B.AssignmentExpression => n.type === 'AssignmentExpression',
	))
		if (n.left.type === 'Identifier') out.delete(n.left.name);
	return out;
}

/** Whether a list of statements never runs to its end. */
function leaves(list: readonly B.Statement[]): boolean {
	const last = list.at(-1);
	if (!last) return false;
	if (last.type === 'ReturnStatement' || last.type === 'ThrowStatement') return true;
	if (last.type === 'BlockStatement') return leaves(last.body);
	return (
		last.type === 'IfStatement' &&
		!!last.alternate &&
		leaves([last.consequent]) &&
		leaves([last.alternate])
	);
}

function isBoolean(at: B.Node | null | undefined, known: ReadonlySet<string>): boolean {
	const e = at && plain(at);
	switch (e?.type) {
		case 'BooleanLiteral':
			return true;
		case 'UnaryExpression':
			return e.operator === '!';
		case 'BinaryExpression':
			return COMPARES.test(e.operator);
		case 'LogicalExpression':
			return e.operator !== '??' && isBoolean(e.left, known) && isBoolean(e.right, known);
		case 'ConditionalExpression':
			return isBoolean(e.consequent, known) && isBoolean(e.alternate, known);
		case 'CallExpression':
			return e.callee.type === 'Identifier' && known.has(e.callee.name);
		default:
			return false;
	}
}

function givesBoolean(f: Fn, known: ReadonlySet<string>): boolean {
	if (f.async || f.generator || f.returnType) return false;
	if (f.body.type !== 'BlockStatement') return isBoolean(f.body, known);
	const results = find(
		f.body,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
		(n) => !isFunction(n),
	);
	return leaves(f.body.body) && results.every((r) => isBoolean(r.argument, known));
}

export function booleanResults(project: Project): void {
	for (const { program, untyped } of project.files) {
		if (!untyped) continue;
		const functions = namedFunctions(program);
		const known = new Set<string>();
		for (let before = -1; before < known.size;) {
			before = known.size;
			for (const [name, f] of functions) if (givesBoolean(f, known)) known.add(name);
		}
		for (const name of known) (functions.get(name) as Fn).returnType = typed(keyword('Boolean'));
	}
}
