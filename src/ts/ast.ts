// A small TypeScript syntax tree: just the constructs translated VBA needs. The translator builds
// it and `TsPrinter` writes it as formatted source (tabs, single quotes, semicolons) with a
// source map. Each node may carry the VBA position it came from (`at`) and a trailing comment.

/** A position in the VBA source (1-based line and column), for the source map. */
export interface SourceAt {
	readonly line: number;
	readonly column: number;
}

/** What every statement and class member may carry. */
interface Located {
	/** The VBA position the node came from. */
	readonly at?: SourceAt | undefined;
	/** A `//` comment written after the node on its last line (without the slashes). */
	readonly trailing?: string | undefined;
	/** A `//` comment after the `{` of a block. */
	readonly heading?: string | undefined;
}

/** A field of an interface or a member of an enum, with the comments of its own lines. */
interface Listed {
	readonly name: string;
	readonly before?: readonly string[] | undefined;
	readonly trailing?: string | undefined;
}

/** What the operands of a comparison were declared as. */
export interface Declared {
	readonly type: string;
	/** Whether the type lists its values: a Boolean or an Enum. */
	readonly isListed: boolean;
	/** Of an Enum: the member (`#name`) that each number and each member's name stands for. */
	readonly members?: ReadonlyMap<string, string> | undefined;
}

export type Expr =
	| { readonly kind: 'id'; readonly name: string }
	| { readonly kind: 'lit'; readonly text: string }
	| { readonly kind: 'str'; readonly value: string }
	| { readonly kind: 'spread'; readonly operand: Expr }
	| { readonly kind: 'await'; readonly operand: Expr }
	| {
			readonly kind: 'binary';
			readonly op: string;
			readonly left: Expr;
			readonly right: Expr;
			/** Of a comparison with a constant or a variable: the type it is made in (narrowing.ts). */
			readonly declared?: (() => Declared) | undefined;
			/** Which side is a constant. */
			readonly constant?: 'left' | 'right' | undefined;
	  }
	| { readonly kind: 'unary'; readonly op: '!' | '-' | '+' | '~'; readonly operand: Expr }
	| { readonly kind: 'postfix'; readonly op: '++' | '--' | '!'; readonly operand: Expr }
	/** `operand as type`. */
	| { readonly kind: 'as'; readonly operand: Expr; readonly type: string }
	| {
			readonly kind: 'call';
			readonly callee: Expr;
			readonly args: readonly Expr[];
			readonly typeArgs?: readonly string[] | undefined;
	  }
	| {
			readonly kind: 'new';
			readonly callee: Expr;
			readonly args: readonly Expr[];
			readonly typeArgs?: readonly string[] | undefined;
	  }
	| {
			readonly kind: 'member';
			readonly object: Expr;
			readonly name: string;
			/** Written as `object['name']` though it could be `object.name`. */
			readonly quoted?: boolean;
			/** A member of an Enum: a value, not a field. */
			readonly constant?: boolean;
	  }
	| { readonly kind: 'index'; readonly object: Expr; readonly index: Expr }
	| { readonly kind: 'assign'; readonly op: string; readonly target: Expr; readonly value: Expr }
	| { readonly kind: 'cond'; readonly test: Expr; readonly then: Expr; readonly else: Expr }
	| { readonly kind: 'array'; readonly items: readonly Expr[] }
	| {
			readonly kind: 'object';
			readonly entries: readonly { readonly name: string; readonly value: Expr }[];
	  }
	/** A template literal: text parts and the expressions between them. */
	| { readonly kind: 'template'; readonly parts: readonly (string | Expr)[] }
	| {
			readonly kind: 'arrow';
			readonly async?: boolean | undefined;
			readonly params: readonly Param[];
			readonly body: Expr | readonly Stmt[];
	  };

/** A function or method parameter. */
export interface Param {
	readonly name: string;
	readonly type?: string | undefined;
	/** `name?: T`. */
	readonly optional?: boolean | undefined;
	/** `name: T = value`. */
	readonly init?: Expr | undefined;
	/** `...name: T[]`. */
	readonly rest?: boolean | undefined;
}

export interface FunctionDecl extends Located {
	readonly kind: 'function';
	readonly async?: boolean | undefined;
	readonly name: string;
	readonly params: readonly Param[];
	readonly returnType?: string | undefined;
	readonly body: readonly Stmt[];
	readonly exported?: boolean | undefined;
}

export interface IfStmt extends Located {
	readonly kind: 'if';
	readonly test: Expr;
	readonly then: readonly Stmt[];
	/** The else part: statements, or an `else if`. */
	readonly else?: readonly Stmt[] | IfStmt | undefined;
	/** A `//` comment after `else {`. */
	readonly elseHeading?: string | undefined;
}

export interface SwitchCase {
	/** The case values; empty for `default`. */
	readonly tests: readonly Expr[];
	readonly body: readonly Stmt[];
	readonly heading?: string | undefined;
}

export type Stmt =
	| {
			readonly kind: 'moduleScope';
			readonly name: string;
			readonly members: ReadonlyMap<string, 'variable' | 'procedure'>;
	  }
	| (Located & { readonly kind: 'expr'; readonly expr: Expr })
	| (Located & {
			readonly kind: 'var';
			readonly keyword: 'let' | 'const';
			readonly name: string;
			readonly type?: string | undefined;
			readonly init?: Expr | undefined;
			readonly exported?: boolean | undefined;
	  })
	| IfStmt
	| (Located & {
			readonly kind: 'for';
			/** Omitted (with test and update) for `for (;;)`. */
			readonly init?: Expr | undefined;
			readonly test?: Expr | undefined;
			readonly update?: Expr | undefined;
			readonly body: readonly Stmt[];
	  })
	| (Located & {
			readonly kind: 'forOf';
			/** `for await (... of ...)`. */
			readonly await?: boolean | undefined;
			readonly left: Expr;
			readonly right: Expr;
			readonly body: readonly Stmt[];
	  })
	| (Located & { readonly kind: 'while'; readonly test: Expr; readonly body: readonly Stmt[] })
	| (Located & { readonly kind: 'doWhile'; readonly body: readonly Stmt[]; readonly test: Expr })
	| (Located & {
			readonly kind: 'switch';
			readonly subject: Expr;
			/** The type that the subject was declared with (narrowing.ts). */
			readonly declared?: (() => Declared) | undefined;
			readonly cases: readonly SwitchCase[];
	  })
	| (Located & { readonly kind: 'return'; readonly value?: Expr | undefined })
	| (Located & { readonly kind: 'break' | 'continue'; readonly label?: string | undefined })
	| (Located & { readonly kind: 'throw'; readonly value: Expr })
	| (Located & {
			readonly kind: 'try';
			readonly block: readonly Stmt[];
			readonly param?: string | undefined;
			readonly handler?: readonly Stmt[] | undefined;
			readonly finalizer?: readonly Stmt[] | undefined;
	  })
	| (Located & { readonly kind: 'block'; readonly body: readonly Stmt[] })
	| (Located & { readonly kind: 'labeled'; readonly label: string; readonly body: Stmt })
	| (Located & { readonly kind: 'comment'; readonly text: string })
	| { readonly kind: 'blank' }
	| FunctionDecl
	| (Located & {
			readonly kind: 'class';
			readonly name: string;
			readonly exported?: boolean | undefined;
			readonly extends?: string | undefined;
			readonly implements?: readonly string[] | undefined;
			readonly members: readonly ClassMember[];
	  })
	| (Located & {
			readonly kind: 'interface';
			readonly name: string;
			readonly exported?: boolean | undefined;
			readonly fields: readonly (Listed & { readonly type: string })[];
			/** Comments after the last field. */
			readonly after?: readonly string[] | undefined;
	  })
	| (Located & {
			readonly kind: 'enum';
			readonly name: string;
			readonly exported?: boolean | undefined;
			readonly members: readonly (Listed & { readonly value?: Expr | undefined })[];
			readonly after?: readonly string[] | undefined;
	  })
	| (Located & {
			readonly kind: 'typeAlias';
			readonly name: string;
			readonly type: string;
			readonly exported?: boolean | undefined;
	  })
	| {
			readonly kind: 'import';
			readonly names: readonly {
				readonly name: string;
				readonly alias?: string | undefined;
				readonly onlyType?: boolean | undefined;
			}[];
			readonly types?: readonly string[] | undefined;
			readonly namespace?: string | undefined;
			readonly from: string;
	  }
	/** `export { name };` for declarations that do not say `export` themselves. */
	| { readonly kind: 'exportList'; readonly names: readonly string[] };

export type ClassMember =
	| (Located & {
			readonly kind: 'field';
			readonly name: string;
			readonly type?: string | undefined;
			readonly init?: Expr | undefined;
			readonly access?: 'private' | 'public' | undefined;
			readonly readonly?: boolean | undefined;
			readonly static?: boolean | undefined;
	  })
	| (Located & {
			readonly kind: 'method' | 'get' | 'set' | 'constructor';
			readonly async?: boolean | undefined;
			readonly name: string;
			readonly params: readonly Param[];
			readonly returnType?: string | undefined;
			readonly body: readonly Stmt[];
			readonly access?: 'private' | 'public' | undefined;
	  })
	| (Located & { readonly kind: 'comment'; readonly text: string })
	| { readonly kind: 'blank' };

/** Builders for the common expressions. */
export const id = (name: string): Expr => ({ kind: 'id', name });
export const lit = (text: string): Expr => ({ kind: 'lit', text });
/** `operand as type`. */
export const castTo = (operand: Expr, type: string): Expr => ({ kind: 'as', operand, type });

/** `value!`, for what only TypeScript thinks may be missing: an element of an array. */
export const present = (value: Expr): Expr =>
	value.kind === 'index' ? { kind: 'postfix', op: '!', operand: value } : value;

export const str = (value: string): Expr => ({ kind: 'str', value });
export const call = (callee: Expr | string, args: readonly Expr[] = []): Expr => ({
	kind: 'call',
	callee: typeof callee === 'string' ? id(callee) : callee,
	args,
});
export const member = (object: Expr, name: string): Expr => ({ kind: 'member', object, name });
export const binary = (op: string, left: Expr, right: Expr): Expr => ({
	kind: 'binary',
	op,
	left,
	right,
});
export const assign = (target: Expr, value: Expr, op = '='): Expr => ({
	kind: 'assign',
	op,
	target,
	value,
});
export const exprStmt = (expr: Expr, at?: SourceAt): Stmt => ({ kind: 'expr', expr, at });
