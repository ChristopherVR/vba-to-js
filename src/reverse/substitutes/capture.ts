// Which variables a closure captures. VBA has no closures, so a variable a nested function uses
// from an enclosing function lives in an environment object (a generated class with one field
// per captured variable) that the function and the closure share. TypeScript gives each turn of
// a loop its own `let` and `const` variables, so a loop that declares a captured variable has an
// environment of its own, made afresh each turn, whose `Parent` is the enclosing one.
//
// `analyseCaptures` resolves every name of a top-level function (with its nested functions) to
// its declaration, the way TypeScript's block scoping does, and records:
// - the captured bindings, by the identifier that declares them, with the scope that owns them
//   (the function, or the innermost loop around the declaration);
// - the owners that need an environment, and each one's enclosing environment;
// - the nested functions, and whether each needs the environment it was made in.
//
// A function written in place (an array method's callback, an immediately invoked function, see
// inline-callbacks.ts) is part of the function around it, and owns an environment the way a loop
// does: each call of it has its own parameters.
import type * as B from '@babel/types';
import { declaredLengthCall } from '../declared-length';
import { boundArguments, isGoSubTarget, propertyStore, variantInvocation } from '../function-shape';
import { inlinedFunction } from './inline-callbacks';
import {
	FUNCTIONS,
	isFunctionType,
	LOOPS,
	patternIds,
	Scope,
	SKIP_KEYS,
	type Binding,
	type CaptureAnalysis,
	type Owner,
} from './scopes';

export { patternIds, type Binding, type CaptureAnalysis, type Owner };

class Analyser {
	constructor(private readonly helpers: ReadonlyMap<string, string>) {}

	readonly result: CaptureAnalysis = {
		declared: new Map(),
		references: new Map(),
		fields: new Map(),
		parent: new Map(),
		fnOf: new Map(),
		needsEnv: new Set(),
		functions: [],
		inlined: new Set(),
		names: new Map(),
	};
	/** Each function's enclosing function. */
	private readonly outer = new Map<B.Node, B.Node | null>();
	/** Each owner's enclosing owner (inside its function, or the one the function was made in). */
	private readonly ownerParent = new Map<Owner, Owner | null>();
	private budget = 2_000_000;
	/** Nested functions written as GoSub subroutines: part of the procedure around them. */
	private readonly subroutines = new Set<B.Node>();

	declare(scope: Scope, id: B.Identifier, header = false, callable = false): void {
		const b: Binding = {
			name: id.name,
			id,
			fn: scope.fn,
			owner: scope.owner,
			header,
			callable: callable || isFunctionType(id),
			captured: false,
		};
		scope.names.set(id.name, b);
		this.result.declared.set(id, b);
	}

	/** Declares a block's `let`, `const`, functions and classes before its statements run. */
	hoist(scope: Scope, body: readonly B.Node[], fnScope: Scope): void {
		for (const s of body) {
			const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
			if (d.type === 'VariableDeclaration') {
				const target = d.kind === 'var' ? fnScope : scope;
				for (const v of d.declarations) {
					const fnInit =
						v.init?.type === 'ArrowFunctionExpression' || v.init?.type === 'FunctionExpression';
					for (const id of patternIds(v.id)) this.declare(target, id, false, fnInit);
				}
			} else if (d.type === 'FunctionDeclaration' && d.id) this.declare(scope, d.id, false, true);
			else if (d.type === 'ClassDeclaration' && d.id) this.declare(scope, d.id);
		}
	}

	fn(node: B.Node, parent: Scope | null): void {
		const f = node as B.Function;
		this.result.functions.push(node);
		this.outer.set(node, parent?.fn ?? null);
		this.ownerParent.set(node, parent?.owner ?? null);
		this.result.fnOf.set(node, node);
		const scope = new Scope(parent, node, node);
		for (const p of f.params) for (const id of patternIds(p)) this.declare(scope, id);
		for (const p of f.params) this.visitPatternDefaults(p, scope);
		if (f.body.type === 'BlockStatement') {
			const body = f.body.body;
			// The statements of a procedure that counts object references are inside its `try`.
			const last = body.at(-1);
			const own = last?.type === 'TryStatement' && this.counts(last) ? last.block.body : body;
			for (const st of own)
				if (st.type === 'FunctionDeclaration' && isGoSubTarget(st, own)) this.subroutines.add(st);
			this.hoist(scope, body, scope);
			for (const s of f.body.body) this.visit(s, scope, scope);
		} else this.visit(f.body, scope, scope);
	}

	/** `try { ... } finally { finishObjects(); }`, which the translator writes. */
	private counts(node: B.TryStatement): boolean {
		const call = node.finalizer?.body[0];
		return (
			call?.type === 'ExpressionStatement' &&
			call.expression.type === 'CallExpression' &&
			call.expression.callee.type === 'Identifier' &&
			this.helpers.get(call.expression.callee.name) === 'finishObjects'
		);
	}

	private visitPatternDefaults(p: B.Node, scope: Scope): void {
		if (p.type === 'AssignmentPattern') this.visit(p.right, scope, scope);
	}

	private loop(node: B.Node, scope: Scope, fnScope: Scope): void {
		this.ownerParent.set(node, scope.owner);
		this.result.fnOf.set(node, scope.fn);
		const inner = new Scope(scope, scope.fn, node);
		if (node.type === 'ForStatement') {
			if (node.init?.type === 'VariableDeclaration') {
				const target = node.init.kind === 'var' ? fnScope : inner;
				for (const v of node.init.declarations)
					for (const id of patternIds(v.id)) this.declare(target, id, target === inner);
			}
			this.visit(node.init, inner, fnScope);
			this.visit(node.test, inner, fnScope);
			this.visit(node.update, inner, fnScope);
		} else if (node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
			this.visit(node.right, scope, fnScope);
			if (node.left.type === 'VariableDeclaration') {
				const target = node.left.kind === 'var' ? fnScope : inner;
				for (const v of node.left.declarations)
					for (const id of patternIds(v.id)) this.declare(target, id, target === inner);
				for (const v of node.left.declarations) this.visit(v.init, inner, fnScope);
			} else this.visit(node.left, inner, fnScope);
		} else if (node.type === 'WhileStatement' || node.type === 'DoWhileStatement') {
			this.visit(node.test, inner, fnScope);
		}
		const body = (node as B.Loop).body;
		this.visit(body, inner, fnScope);
	}

	/**
	 * A function written in place: an owner inside the function around it, like a loop body. A
	 * GoSub subroutine is one too, without being an inlined function.
	 */
	private inline(node: B.Function, scope: Scope, fnScope: Scope): void {
		if (!this.subroutines.has(node)) this.result.inlined.add(node);
		this.ownerParent.set(node, scope.owner);
		this.result.fnOf.set(node, scope.fn);
		const inner = new Scope(scope, scope.fn, node);
		for (const p of node.params) for (const id of patternIds(p)) this.declare(inner, id, true);
		if (node.body.type === 'BlockStatement') {
			this.hoist(inner, node.body.body, inner);
			for (const s of node.body.body) this.visit(s, inner, inner);
		} else this.visit(node.body, inner, fnScope);
	}

	private reference(id: B.Identifier, scope: Scope): void {
		const b = scope.find(id.name);
		if (!b) return;
		this.result.references.set(id, b);
		if (b.fn === scope.fn) return;
		b.captured = true;
		for (let f: B.Node | null = scope.fn; f && f !== b.fn; f = this.outer.get(f) ?? null)
			this.result.needsEnv.add(f);
	}

	visit(n: unknown, scope: Scope, fnScope: Scope): void {
		if (!n || typeof n !== 'object' || this.budget-- <= 0) return;
		if (Array.isArray(n)) {
			for (const x of n) this.visit(x, scope, fnScope);
			return;
		}
		const node = n as B.Node;
		if (typeof (node as { type?: unknown }).type !== 'string') return;
		if (
			node.type.startsWith('TS') &&
			node.type !== 'TSAsExpression' &&
			node.type !== 'TSNonNullExpression' &&
			node.type !== 'TSSatisfiesExpression' &&
			node.type !== 'TSTypeAssertion' &&
			node.type !== 'TSInstantiationExpression'
		)
			return;
		if (FUNCTIONS.has(node.type)) {
			if (this.subroutines.has(node)) return this.inline(node as B.Function, scope, fnScope);
			if (node.type === 'FunctionExpression' && node.id) {
				// A named function expression sees its own name.
				const own = new Scope(scope, scope.fn, scope.owner);
				this.declare(own, node.id);
				return this.fn(node, own);
			}
			return this.fn(node, scope);
		}
		if (LOOPS.has(node.type)) return this.loop(node, scope, fnScope);
		if (node.type === 'CallExpression') {
			const callee = node.callee;
			// The variables a procedure or a module holds are listed, not captured.
			if (
				callee.type === 'Identifier' &&
				['beginObjects', 'moduleObjects'].includes(this.helpers.get(callee.name) ?? '') &&
				!scope.find(callee.name)
			)
				return;
			if (
				callee.type === 'Identifier' &&
				this.helpers.get(callee.name) === 'boundArgs' &&
				!scope.find(callee.name)
			) {
				const values = boundArguments(
					node,
					(id) => this.helpers.get(id.name) === 'namedArg' && !scope.find(id.name),
				);
				if (values) return this.visit(values, scope, fnScope);
			}
			if (
				callee.type === 'Identifier' &&
				this.helpers.get(callee.name) === 'vbStoreProperty' &&
				!scope.find(callee.name)
			) {
				const setter = propertyStore(node);
				if (setter) return this.visit(setter, scope, fnScope);
			}
			// refTo's accessors are one VBA lvalue. Neither arrow escapes to a
			// generated VBA closure when the call is reconstructed as a variable.
			if (
				callee.type === 'Identifier' &&
				this.helpers.get(callee.name) === 'refTo' &&
				!scope.find(callee.name)
			) {
				const [get, set] = node.arguments;
				if (
					node.arguments.length === 2 &&
					get?.type === 'ArrowFunctionExpression' &&
					get.params.length === 0 &&
					get.body.type !== 'BlockStatement' &&
					((set?.type === 'ArrowFunctionExpression' &&
						set.params.length === 1 &&
						set.body.type === 'AssignmentExpression') ||
						set?.type === 'Identifier' ||
						set?.type === 'MemberExpression')
				) {
					this.inline(get, scope, fnScope);
					if (set.type === 'ArrowFunctionExpression') this.inline(set, scope, fnScope);
					else this.visit(set, scope, fnScope);
					return;
				}
			}
			// A generated Resume Next callback executes in its procedure's local scope.
			if (
				callee.type === 'MemberExpression' &&
				!callee.computed &&
				callee.object.type === 'Identifier' &&
				this.helpers.get(callee.object.name) === 'Err' &&
				!scope.find(callee.object.name) &&
				callee.property.type === 'Identifier' &&
				['resumeTest', 'resumeSubject', 'resumeItems', 'nextHandler'].includes(callee.property.name)
			) {
				const fn = node.arguments[0];
				if (fn?.type === 'ArrowFunctionExpression' && fn.params.length === 0) {
					this.inline(fn, scope, fnScope);
					for (const arg of node.arguments.slice(1)) this.visit(arg, scope, fnScope);
					return;
				}
			}
			if (
				callee.type === 'Identifier' &&
				(this.helpers.get(callee.name) === 'variantCall' ||
					this.helpers.get(callee.name) === 'withArrayRefs' ||
					this.helpers.get(callee.name) === 'unlent') &&
				!scope.find(callee.name)
			) {
				const invoke = variantInvocation(node);
				if (invoke) return this.visit(invoke, scope, fnScope);
			}
			if (
				callee.type === 'Identifier' &&
				this.helpers.get(callee.name) === 'declaredLength' &&
				!scope.find(callee.name)
			) {
				const declared = declaredLengthCall(node);
				if (declared) return this.visit(declared.operand, scope, fnScope);
			}
			const inline = inlinedFunction(node);
			if (inline) {
				if (inline === node.callee) this.inline(inline, scope, fnScope);
				else this.visit(node.callee, scope, fnScope);
				for (const a of node.arguments)
					if (a === inline) this.inline(inline, scope, fnScope);
					else this.visit(a, scope, fnScope);
				return;
			}
		}
		switch (node.type) {
			case 'Identifier':
				return this.reference(node, scope);
			case 'BlockStatement': {
				const inner = new Scope(scope, scope.fn, scope.owner);
				this.hoist(inner, node.body, fnScope);
				for (const s of node.body) this.visit(s, inner, fnScope);
				return;
			}
			case 'CatchClause': {
				const inner = new Scope(scope, scope.fn, scope.owner);
				for (const id of patternIds(node.param)) this.declare(inner, id);
				this.visit(node.body, inner, fnScope);
				return;
			}
			case 'VariableDeclarator':
				if (node.id.type === 'Identifier' && node.init)
					this.result.names.set(node.init, node.id.name);
				this.visitPattern(node.id, scope, fnScope);
				this.visit(node.init, scope, fnScope);
				return;
			case 'FunctionDeclaration':
				return;
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				this.visit(node.object, scope, fnScope);
				if (node.computed) this.visit(node.property, scope, fnScope);
				return;
			case 'ObjectProperty':
				if (node.computed) this.visit(node.key, scope, fnScope);
				this.visit(node.value, scope, fnScope);
				return;
			case 'ClassProperty':
			case 'ClassMethod':
				if (node.computed) this.visit(node.key, scope, fnScope);
				if (node.type === 'ClassProperty') this.visit(node.value, scope, fnScope);
				return;
			case 'LabeledStatement':
				return this.visit(node.body, scope, fnScope);
			case 'BreakStatement':
			case 'ContinueStatement':
				return;
			default:
				break;
		}
		for (const [k, v] of Object.entries(node)) {
			if (SKIP_KEYS.has(k)) continue;
			if (v && typeof v === 'object') this.visit(v, scope, fnScope);
		}
	}

	/** A declaration's pattern: its defaults and computed keys are expressions. */
	private visitPattern(p: B.Node, scope: Scope, fnScope: Scope): void {
		if (p.type === 'AssignmentPattern') {
			this.visitPattern(p.left, scope, fnScope);
			this.visit(p.right, scope, fnScope);
		} else if (p.type === 'ObjectPattern') {
			for (const prop of p.properties) {
				if (prop.type === 'RestElement') continue;
				if (prop.computed) this.visit(prop.key, scope, fnScope);
				this.visitPattern(prop.value as B.Node, scope, fnScope);
			}
		} else if (p.type === 'ArrayPattern') {
			for (const e of p.elements) if (e) this.visitPattern(e, scope, fnScope);
		}
	}

	/** After the walk: the fields of each owner and the environment chain. */
	finish(root: B.Node): void {
		const r = this.result;
		for (const b of r.declared.values()) {
			if (!b.captured) continue;
			const list = r.fields.get(b.owner) ?? [];
			list.push(b);
			r.fields.set(b.owner, list);
		}
		const envParent = (o: Owner | null): Owner | null => {
			for (let p = o; p; p = this.ownerParent.get(p) ?? null) if (r.fields.has(p)) return p;
			return null;
		};
		for (const o of [...r.fields.keys(), ...r.functions])
			r.parent.set(o, envParent(this.ownerParent.get(o) ?? null));
		r.parent.set(root, envParent(this.ownerParent.get(root) ?? null));
	}
}

/** Resolves the names of a top-level function and its nested functions. */
export function analyseCaptures(
	root: B.Node,
	helpers: ReadonlyMap<string, string>,
): CaptureAnalysis {
	const a = new Analyser(helpers);
	a.fn(root, null);
	a.finish(root);
	return a.result;
}
