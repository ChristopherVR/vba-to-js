// What a class of the VBA was in the TypeScript: a class of the program, an error, or an object with
// methods. Other classes are made for something else, as a generator. `console.log` tells them apart.
import type * as B from '@babel/types';
import { find } from './rewrite';

/** A property of an object literal as console.log prints it: `says` for a function or an accessor. */
export interface LiteralPart {
	readonly name: string;
	readonly says: string | null;
}

/** Whether a property is one that code gives a value. */
export const isGetter = ({ says }: LiteralPart): boolean => !!says?.startsWith('[Getter');

/** The body of a class, with where it comes from. */
export type ClassOrigin = B.ClassBody & {
	ofProgram?: true;
	ofError?: true;
	ofLiteral?: readonly LiteralPart[];
	/** The name it had, where VBA cannot have a class of that name (own-type-names.ts). */
	named?: string;
	/** What its objects know of the classes they are of, by field (made-classes.ts). */
	madeBy?: readonly (readonly [field: string, by: string])[];
	/** The field that holds what its objects get under names it does not have (open-classes.ts). */
	others?: string;
};

const LIBRARY_ERROR = /^(?:Type|Range|Syntax|Reference|Eval|URI|Aggregate)?Error$/;

const isClass = (n: B.Node): n is B.Class => /^Class(?:Declaration|Expression)$/.test(n.type);

const baseOf = ({ superClass }: B.Class): string =>
	superClass?.type === 'Identifier' ? superClass.name : '';

/** Notes the classes the program has before others are made for it. */
export function markClasses(programs: readonly B.Program[]): void {
	const classes = programs.flatMap((p) => find(p, isClass));
	for (const c of classes) (c.body as ClassOrigin).ofProgram = true;
	// `class NotFound extends HttpError`, which extends Error.
	const errors = new Set(classes.filter((c) => LIBRARY_ERROR.test(baseOf(c))));
	for (const e of errors) {
		(e.body as ClassOrigin).ofError = true;
		for (const c of classes) if (e.id && baseOf(c) === e.id.name) errors.add(c);
	}
}
