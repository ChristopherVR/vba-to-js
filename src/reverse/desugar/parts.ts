// Code a pass adds to a program, written as TypeScript text: the class an `Error` becomes, the
// members a class that extends `Map` passes on.
import { parse } from '@babel/parser';
import type * as B from '@babel/types';
import { isNode, type Made } from './rewrite';

/** The statements of a text, each node placed where `from` is, for the diagnostics. */
export function statementsOf(text: string, from: B.Node | null = null): B.Statement[] {
	const { program } = parse(text, { sourceType: 'module', plugins: ['typescript'] });
	const at = from?.loc ?? (from as Made | null)?.from;
	const place = (n: unknown): void => {
		if (typeof n !== 'object' || n === null) return;
		if (Array.isArray(n)) return n.forEach(place);
		for (const [key, value] of Object.entries(n)) if (key !== 'loc') place(value);
		if (!isNode(n)) return;
		delete (n as { loc?: unknown }).loc;
		if (at) (n as Made).from = at;
	};
	place(program.body);
	return program.body;
}

export const classOf = (text: string, from: B.Node | null = null): B.ClassDeclaration =>
	statementsOf(text, from)[0] as B.ClassDeclaration;

/** The members of `class { ... }`. */
export const membersOf = (text: string, from: B.Node | null = null): B.ClassBody['body'] =>
	classOf(`class C {\n${text}\n}`, from).body.body;
