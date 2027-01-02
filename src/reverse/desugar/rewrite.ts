// Tools of the desugaring passes: a walk that can replace nodes, copies of subtrees, and builders
// for the nodes a pass writes. A copy or a built node has no lines of its own (the comments of the
// file go by them); `from` says where it stands in the source, for diagnostics.
import type * as B from '@babel/types';

type Any = B.Node & Record<string, unknown>;

/** What a pass says of a node: `from` is the location of what it was made from. */
export interface FunctionDetails {
	readonly name: string;
	readonly length: number;
}

export interface Made {
	from?: B.SourceLocation | null | undefined;
	/** The member a constant key names, if the object is one of a class (constant-keys.ts). */
	named?: string;
	/** The `length` of a function whose parameters are one list now (arguments-object.ts). */
	takes?: number;
	/** An array parameter that the function changes for its caller (array-parameters.ts). */
	changed?: boolean;
	/** An assignment that gives a variable the array it has already, with what was done to it. */
	sameArray?: boolean;
	/** `if (!ownL) l = l2`: shows the parameter what was done to the array that it shares. */
	storesBack?: boolean;
	/** A store of two items that change places: the list has each of them once when both are done. */
	swaps?: boolean;
	/** A loop whose variable is read once it has ended (loop-variables.ts). */
	keepsLast?: boolean;
	/** An item that may not be there, which gives undefined (loose-items.ts). */
	loose?: boolean;
	/** The same of what nobody has said to be an array, if it turns out to be one. */
	open?: boolean;
	/** The same as `loose`, if the object turns out to be a text. */
	asked?: boolean;
	/** `text[i - 1]`, which may be before the first character (signs.ts). */
	before?: boolean;
	/** `u[i]` that is read and not stored into (loose-items.ts). */
	read?: boolean;
	/** A `for` loop whose end changes while it runs (moving-ends.ts). */
	moves?: boolean;
	/** An item that a store may add to the array (loose-items.ts). */
	grows?: boolean;
	/** A `typeof` in a program with symbols, which are texts. */
	symbols?: boolean;
	/** The classes that one extended, which it is written with the members of (inherit.ts). */
	above?: readonly string[];
	/** The name and the length of a function, where the program asks for one (function-details.ts). */
	told?: FunctionDetails;
}

const SKIPPED: ReadonlySet<string> = new Set([
	...['loc', 'from', 'above', 'extra', 'leadingComments', 'trailingComments', 'innerComments'],
]);

export const isNode = (n: unknown): n is Any =>
	typeof n === 'object' && n !== null && typeof (n as { type?: unknown }).type === 'string';

/** What a visitor makes of a node: another one, the node itself, or `false` to leave its inside. */
export type Visit = (n: Any, parent: Any | null, key: string) => B.Node | false | void;

/** Walks what `root` holds; a node the visitor returns takes the place of the one it was given. */
export function rewrite(root: B.Node, visit: Visit): void {
	const inside = (n: Any): void => {
		for (const [key, value] of Object.entries(n)) {
			if (SKIPPED.has(key) || typeof value !== 'object' || value === null) continue;
			if (Array.isArray(value))
				value.forEach((item, i) => {
					if (isNode(item)) step(item, n, key, (next) => void (value[i] = next));
				});
			else if (isNode(value)) step(value, n, key, (next) => void ((n as any)[key] = next));
		}
	};
	const step = (n: Any, parent: Any, key: string, store: (next: B.Node) => void): void => {
		const made = visit(n, parent, key);
		if (made === false) return;
		if (made && made !== n) {
			(made as Made).from ??= n.loc ?? (n as Made).from;
			store(made);
			inside(made as Any);
		} else inside(n);
	};
	// The depth is bounded by the parser, which recurses in the same way.
	inside(root as Any);
}

/** Every node inside `root` (and `root`) that `test` accepts, in source order. */
export function find<T extends B.Node>(
	root: B.Node | null | undefined,
	test: (n: B.Node) => n is T,
	into: (n: B.Node) => boolean = () => true,
): T[] {
	const out: T[] = [];
	if (!root) return out;
	if (test(root)) out.push(root);
	rewrite(root, (n) => {
		if (test(n)) out.push(n);
		return into(n) ? undefined : false;
	});
	return out;
}

/** A copy of a subtree, without lines of its own. */
export function copyOf<T>(n: T): T {
	if (Array.isArray(n)) return n.map((x) => copyOf(x)) as T;
	if (typeof n !== 'object' || n === null) return n;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(n)) {
		if (/Comments$/.test(key)) continue;
		if (key === 'loc') continue;
		out[key] = key === 'extra' || key === 'from' ? value : copyOf(value);
	}
	if (isNode(n)) out.from = n.loc ?? (n as Made).from;
	return out as T;
}

export const isFunction = (n: B.Node): n is B.Function =>
	/^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(
		n.type,
	);

/** Functions with a `this` of their own. */
export const bindsThis = (n: B.Node): boolean =>
	(isFunction(n) && n.type !== 'ArrowFunctionExpression') || n.type === 'ClassBody';

export const id = (name: string): B.Identifier => ({ type: 'Identifier', name }) as B.Identifier;

export const self = (): B.ThisExpression => ({ type: 'ThisExpression' }) as B.ThisExpression;

export const member = (object: B.Expression, name: string): B.MemberExpression =>
	({
		type: 'MemberExpression',
		object,
		property: id(name),
		computed: false,
	}) as B.MemberExpression;

export const call = (
	callee: B.Expression,
	args: B.CallExpression['arguments'] = [],
): B.CallExpression =>
	({ type: 'CallExpression', callee, arguments: args }) as unknown as B.CallExpression;

export const run = (expression: B.Expression): B.ExpressionStatement =>
	({ type: 'ExpressionStatement', expression }) as B.ExpressionStatement;

export const block = (body: B.Statement[]): B.BlockStatement =>
	({ type: 'BlockStatement', body, directives: [] }) as unknown as B.BlockStatement;

export const giveBack = (argument: B.Expression): B.ReturnStatement =>
	({ type: 'ReturnStatement', argument }) as B.ReturnStatement;

export const store = (left: B.LVal, right: B.Expression, operator = '='): B.AssignmentExpression =>
	({ type: 'AssignmentExpression', operator, left, right }) as B.AssignmentExpression;

export const typed = (t: B.TSType): B.TSTypeAnnotation =>
	({ type: 'TSTypeAnnotation', typeAnnotation: t }) as B.TSTypeAnnotation;

export const exported = (declaration: B.Declaration): B.ExportNamedDeclaration =>
	({
		type: 'ExportNamedDeclaration',
		declaration,
		specifiers: [],
		source: null,
	}) as unknown as B.ExportNamedDeclaration;

export const variable = (
	kind: 'const' | 'let',
	name: string,
	init: B.Expression | null,
	type?: B.TSType | null,
): B.VariableDeclaration =>
	({
		type: 'VariableDeclaration',
		kind,
		declarations: [
			{
				type: 'VariableDeclarator',
				id: { ...id(name), ...(type ? { typeAnnotation: typed(type) } : {}) },
				init,
			},
		],
	}) as unknown as B.VariableDeclaration;

/** `log.close ? yes : no`. */
export const ifThere = (test: B.Expression, yes: B.Expression, no: B.Expression): B.Expression =>
	({
		type: 'ConditionalExpression',
		test,
		consequent: yes,
		alternate: no,
	}) as unknown as B.Expression;

/** The name of a member that is written as a plain name. */
export const keyName = (m: B.Node): string | null => {
	const { key, computed } = m as { key?: B.Node; computed?: boolean };
	if (!key || computed) return null;
	if (key.type === 'PrivateName') return key.id.name;
	return key.type === 'Identifier' ? key.name : null;
};
