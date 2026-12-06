// The JavaScript IR: a deliberately small subset of JavaScript that lowering produces and the
// emitter prints. It has no free identifiers: every name is a `JsId` minted by the `NameMangler`
// (or one of the fixed internal names), every runtime call goes through `rt` (the injected `$`
// object) and every property access names an allowed ABI property. That is what lets the sandbox
// guarantee generated code cannot reach a global.

/** A generated identifier. Only `NameMangler` and `internal()` create them. */
export interface JsId {
	readonly k: 'id';
	readonly name: string;
}

export type JsLiteral = number | string | boolean | bigint | null | undefined;

export type BinaryOp =
	| '+'
	| '-'
	| '*'
	| '/'
	| '%'
	| '<'
	| '<='
	| '>'
	| '>='
	| '==='
	| '!=='
	| '&&'
	| '||'
	| '&'
	| '|'
	| '^';

export type UnaryOp = '-' | '!' | '~' | '++' | '--';

export type JsExpr =
	| JsId
	| { readonly k: 'lit'; readonly value: JsLiteral }
	/** `$.member`: a member of the injected runtime object (an ABI name). */
	| { readonly k: 'rt'; readonly member: string }
	/** `object.prop`: `prop` is an ABI property or a mangled field name. */
	| { readonly k: 'prop'; readonly object: JsExpr; readonly prop: string }
	| { readonly k: 'call'; readonly callee: JsExpr; readonly args: readonly JsExpr[] }
	| { readonly k: 'bin'; readonly op: BinaryOp; readonly left: JsExpr; readonly right: JsExpr }
	/** Prefix unary; `++`/`--` only on an assignable target. */
	| { readonly k: 'unary'; readonly op: UnaryOp; readonly operand: JsExpr }
	| { readonly k: 'cond'; readonly test: JsExpr; readonly then: JsExpr; readonly else: JsExpr }
	| { readonly k: 'assign'; readonly target: JsId | JsPropExpr; readonly value: JsExpr }
	| { readonly k: 'array'; readonly items: readonly JsExpr[] }
	| { readonly k: 'seq'; readonly items: readonly JsExpr[] }
	| { readonly k: 'await'; readonly operand: JsExpr }
	/** An arrow function (refs over variables, event handler adapters). */
	| {
			readonly k: 'arrow';
			readonly params: readonly JsId[];
			readonly body: JsExpr | readonly JsStmt[];
			readonly async: boolean;
	  };

export type JsPropExpr = Extract<JsExpr, { k: 'prop' }>;

export interface JsSwitchCase {
	/** Null is `default:`. */
	readonly test: JsExpr | null;
	readonly body: readonly JsStmt[];
}

export type JsStmt =
	| { readonly k: 'expr'; readonly expr: JsExpr }
	| {
			readonly k: 'let';
			readonly kind: 'let' | 'const';
			readonly id: JsId;
			readonly init: JsExpr | null;
	  }
	| {
			readonly k: 'if';
			readonly test: JsExpr;
			readonly then: readonly JsStmt[];
			readonly else: readonly JsStmt[] | null;
	  }
	/** `label: while (test) body`; lowering expresses every loop with it. */
	| {
			readonly k: 'while';
			readonly label: JsId | null;
			readonly test: JsExpr;
			readonly body: readonly JsStmt[];
	  }
	| { readonly k: 'break'; readonly label: JsId | null }
	| { readonly k: 'continue'; readonly label: JsId | null }
	| { readonly k: 'return'; readonly value: JsExpr | null }
	| { readonly k: 'throw'; readonly value: JsExpr }
	| {
			readonly k: 'try';
			readonly block: readonly JsStmt[];
			readonly param: JsId | null;
			readonly handler: readonly JsStmt[] | null;
			readonly finalizer: readonly JsStmt[] | null;
	  }
	| { readonly k: 'switch'; readonly discriminant: JsExpr; readonly cases: readonly JsSwitchCase[] }
	| { readonly k: 'block'; readonly body: readonly JsStmt[] }
	| { readonly k: 'function'; readonly fn: JsFunction }
	/** A comment line (source mapping aid); `*` and `/` are escaped by the emitter. */
	| { readonly k: 'comment'; readonly text: string };

export interface JsFunction {
	readonly id: JsId;
	readonly params: readonly JsId[];
	/** A rest parameter (`...args`), for ParamArray. */
	readonly rest: JsId | null;
	readonly async: boolean;
	readonly body: readonly JsStmt[];
}

/** A whole program: statements run once inside the sandbox with `$` bound to the runtime. */
export interface JsProgram {
	readonly body: readonly JsStmt[];
}
