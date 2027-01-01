// `const store = (() => { let n = 0; ... return { add, size }; })();` at the top of a file: the
// function that is called once gets a name, and the variable what it gives. What its inner functions
// share then lives in a procedure, as it does everywhere else.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { declared, type Project } from './files';
import { call, find, id, isFunction } from './rewrite';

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

export function moduleFunctions(project: Project): void {
	for (const { program } of project.files)
		program.body = program.body.flatMap((s) => {
			const made: B.Statement[] = [];
			const named = (e: B.Node | null | undefined, name: string): B.Expression | null => {
				const at = calledAtOnce(e);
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
					const next = named(v.init, `make${name.charAt(0).toUpperCase()}${name.slice(1)}`);
					if (next) v.init = next;
				}
			} else if (s.type === 'ExportDefaultDeclaration') {
				const next = named(s.declaration, 'makeDefault');
				if (next) s.declaration = next;
			}
			return [...made, s];
		});
}
