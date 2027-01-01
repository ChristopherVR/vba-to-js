// `const store = (() => { let n = 0; ... return { add, size }; })();` at the top of a file: the
// function that is called once gets a name, and the variable what it gives. What its inner functions
// share then lives in a procedure, as it does everywhere else. So does what a callback shares with the
// functions it makes: `const log = levels.map((l) => (m) => l + m);`.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type Project } from './files';
import { annotationOf } from './annotations';
import { nameOf } from './name-index';
import { block, call, copyOf, find, giveBack, id, isFunction, typed } from './rewrite';

type Called = B.FunctionExpression | B.ArrowFunctionExpression;

/** The function that an expression makes and calls. */
function calledAtOnce(e: B.Node | null | undefined): { f: Called; call: B.CallExpression } | null {
	const at = e && plain(e);
	if (at?.type !== 'CallExpression') return null;
	const f = plain(at.callee);
	if (f.type !== 'FunctionExpression' && f.type !== 'ArrowFunctionExpression') return null;
	if (f.body.type !== 'BlockStatement' || f.async || f.generator) return null;
	const usesThis =
		find(
			f.body,
			(n) => n.type === 'ThisExpression',
			(n) => !isFunction(n) || n.type === 'ArrowFunctionExpression',
		).length > 0;
	return usesThis || !find(f.body, isFunction).length ? null : { f, call: at };
}

/** `(() => e)()`. */
function within(
	e: B.Expression,
	type: B.TSType | null | undefined,
): ReturnType<typeof calledAtOnce> {
	const f = {
		...{ type: 'ArrowFunctionExpression', params: [], body: block([giveBack(e)]), loc: e.loc },
		...(type && { returnType: typed(copyOf(type)) }),
	} as unknown as Called;
	return { f, call: call(f, []) as B.CallExpression };
}

/** Methods whose callback is written as a loop where it stands. */
const WALKS = /^(?:map|flatMap|forEach|filter|find|findIndex|some|every|reduce|reduceRight|from)$/;

/** The names that a function declares: its parameters and variables. */
function namesIn(f: B.Node): Set<string> {
	const of = (n: B.Node | null | undefined): string[] =>
		find(n, (x): x is B.Identifier => x.type === 'Identifier').map((x) => x.name);
	const { params, body } = f as B.ArrowFunctionExpression;
	const own = find(
		body,
		(n): n is B.VariableDeclarator => n.type === 'VariableDeclarator',
		(n) => !isFunction(n),
	);
	return new Set([...params.flatMap(of), ...own.flatMap((d) => of(d.id))]);
}

/** Whether a callback of `list.map(...)` in `e` makes functions that use its variables. */
function makesFunctions(e: B.Node | null | undefined): boolean {
	if (!e || isFunction(e)) return false;
	const walks = find(
		e,
		(n): n is B.CallExpression =>
			n.type === 'CallExpression' &&
			n.callee.type === 'MemberExpression' &&
			WALKS.test(nameOf(n.callee.property) ?? ''),
		(n) => !isFunction(n),
	);
	return walks.some((w) =>
		w.arguments.some((f) => {
			if (f.type !== 'ArrowFunctionExpression' || f.async) return false;
			const names = namesIn(f);
			return find(f.body, isFunction).some(
				(inner) =>
					find(inner, (n): n is B.Identifier => n.type === 'Identifier' && names.has(n.name))
						.length > 0,
			);
		}),
	);
}

export function moduleFunctions(project: Project): void {
	for (const { program } of project.files)
		program.body = program.body.flatMap((s) => {
			const made: B.Statement[] = [];
			const named = (
				e: B.Node | null | undefined,
				name: string,
				type?: B.TSType | null,
			): B.Expression | null => {
				const at =
					calledAtOnce(e) ?? (e && makesFunctions(e) ? within(e as B.Expression, type) : null);
				if (!at) return null;
				const own = project.names.fresh(name);
				made.push({
					...{ type: 'FunctionDeclaration', id: id(own), params: at.f.params, body: at.f.body },
					...{ async: false, generator: false, loc: at.f.loc },
					...(at.f.returnType && { returnType: at.f.returnType }),
				} as B.FunctionDeclaration);
				return { ...call(id(own), at.call.arguments as B.Expression[]), loc: at.call.loc ?? null };
			};
			const d = declared(s);
			if (d.type === 'VariableDeclaration') {
				for (const v of d.declarations) {
					const name = v.id.type === 'Identifier' ? v.id.name : 'Parts';
					const next = named(
						v.init,
						`make${name.charAt(0).toUpperCase()}${name.slice(1)}`,
						annotationOf(v.id),
					);
					if (next) v.init = next;
				}
			} else if (s.type === 'ExportDefaultDeclaration') {
				const next = named(s.declaration, 'makeDefault');
				if (next) s.declaration = next;
			}
			return [...made, s];
		});
}
