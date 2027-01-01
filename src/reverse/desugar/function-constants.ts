// `export const add = (a: number, b?: number) => a + (b ?? 1)`: a constant of a file that holds a
// function is a function of that name, which VBA has as a procedure. (As a value it would be an
// object that each call goes through.)
import type * as B from '@babel/types';
import { isStatementLike } from '../function-shape';
import { type Made, block, giveBack, run } from './rewrite';
import { declared, type Project } from './files';
import { usesThis } from './replacement';

type Held = B.ArrowFunctionExpression | B.FunctionExpression;

const isVoid = (f: Held): boolean =>
	f.returnType?.type === 'TSTypeAnnotation' && f.returnType.typeAnnotation.type === 'TSVoidKeyword';

/** Whether a function says all that a declaration would: its variable's type names no parameter. */
function isWhole(v: B.VariableDeclarator, f: Held): boolean {
	if (v.id.type !== 'Identifier') return false;
	return !v.id.typeAnnotation || (f.params.length === 0 && !!f.returnType);
}

function bodyOf(f: Held): B.BlockStatement {
	if (f.body.type === 'BlockStatement') return f.body;
	const quiet = isVoid(f) || (!f.returnType && isStatementLike(f.body));
	const only = quiet ? run(f.body) : giveBack(f.body);
	return Object.assign(block([Object.assign(only, { loc: f.body.loc })]), { loc: f.body.loc });
}

/** The function declaration a constant is, or null for any other. */
function asFunction(v: B.VariableDeclarator, at: B.Node): B.FunctionDeclaration | null {
	const f = v.init;
	if (f?.type !== 'ArrowFunctionExpression' && f?.type !== 'FunctionExpression') return null;
	if (!isWhole(v, f) || usesThis(f.body)) return null;
	// A function that names itself, or reads its arguments, is left as it is.
	if (f.type === 'FunctionExpression' && f.id && f.id.name !== (v.id as B.Identifier).name)
		return null;
	return {
		type: 'FunctionDeclaration',
		id: { type: 'Identifier', name: (v.id as B.Identifier).name, loc: v.id.loc },
		params: f.params,
		body: bodyOf(f),
		returnType: f.returnType,
		typeParameters: f.typeParameters,
		async: f.async,
		generator: f.type === 'FunctionExpression' && !!f.generator,
		loc: at.loc,
		told: (f as Made).told,
	} as unknown as B.FunctionDeclaration;
}

export function functionConstants({ files }: Project): void {
	for (const { program } of files) {
		program.body = program.body.map((s) => {
			const d = declared(s);
			const [v] = d.type === 'VariableDeclaration' ? d.declarations : [];
			if (d.type !== 'VariableDeclaration' || d.kind !== 'const' || !v) return s;
			if (d.declarations.length !== 1) return s;
			const f = asFunction(v, s);
			if (!f) return s;
			if (s === d) return f;
			(s as B.ExportNamedDeclaration).declaration = f;
			return s;
		});
	}
}
