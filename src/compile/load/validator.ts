// Audits generated JavaScript before it is evaluated. The emitter already refuses bad names; this
// is the second, independent line of defence. It parses the text with a real JavaScript parser
// (acorn), so comments, regular expressions, line terminators and escapes are read exactly as the
// engine reads them, and accepts the program only when
// - every node is of a kind the emitter writes (no `new`, `this`, `class`, templates, regular
//   expressions, object literals, generators, `typeof`, `delete`, `in`, `instanceof`, optional
//   chaining, computed member access, `var`, imports or `with`);
// - every identifier read or written is the runtime object `$` or a name declared in a scope
//   enclosing it (let, const, function, parameter, catch binding), and matches the mangling
//   pattern;
// - every property access (`.name`) names an ABI member or value property or a mangled field.
import { parse, type Node } from 'acorn';
import { isAllowedIdentifier, isAllowedProperty } from '../emit/names';

export class AuditError extends Error {
	override readonly name = 'AuditError';
	constructor(message: string, offset: number) {
		super(`${message} (at offset ${offset})`);
	}
}

/** A loose view of an acorn node: the walker reads fields by name. */
type AnyNode = Node & Record<string, unknown>;

const BINARY = new Set([
	'+',
	'-',
	'*',
	'/',
	'%',
	'<',
	'<=',
	'>',
	'>=',
	'===',
	'!==',
	'&',
	'|',
	'^',
]);
const LOGICAL = new Set(['&&', '||']);
const UNARY = new Set(['-', '!', '~', 'void']);
const ASSIGN = new Set(['=']);

/** Node kinds whose children are walked with no check of their own. */
const PLAIN = new Set([
	'ExpressionStatement',
	'ReturnStatement',
	'IfStatement',
	'WhileStatement',
	'ThrowStatement',
	'TryStatement',
	'EmptyStatement',
	'ArrayExpression',
	'SpreadElement',
	'ConditionalExpression',
	'SequenceExpression',
	'AwaitExpression',
]);

/** One lexical scope: the names it declares, then its parent's. */
class Scope {
	private readonly names = new Set<string>();
	constructor(private readonly parent: Scope | null) {}
	declare(name: string): void {
		this.names.add(name);
	}
	has(name: string): boolean {
		return this.names.has(name) || (this.parent?.has(name) ?? false);
	}
}

/**
 * Audits generated JavaScript before it is evaluated: parses it and accepts it only when every
 * node kind, identifier and property is one the emitter writes (see the file comment).
 */
export class SandboxValidator {
	/** Throws `AuditError` when `source` is not safe to evaluate. */
	validate(source: string): void {
		let program: AnyNode;
		try {
			program = parse(source, {
				ecmaVersion: 2022,
				sourceType: 'script',
				allowReturnOutsideFunction: true,
				onComment: (block, _text, start) => {
					if (block) throw new AuditError('Block comments are not emitted', start);
				},
			}) as unknown as AnyNode;
		} catch (e) {
			if (e instanceof AuditError) throw e;
			throw new AuditError(
				`Unparsable output: ${(e as Error).message}`,
				(e as { pos?: number }).pos ?? 0,
			);
		}
		this.statements(program.body as AnyNode[], new Scope(null));
	}

	/** A statement list in `scope`: declares its functions and lexical names first, then walks it. */
	private statements(body: readonly AnyNode[], scope: Scope): void {
		for (const s of body) this.hoist(s, scope);
		for (const s of body) this.node(s, scope);
	}

	private hoist(s: AnyNode, scope: Scope): void {
		if (s.type === 'FunctionDeclaration') scope.declare(this.binding(s.id as AnyNode));
		if (s.type === 'VariableDeclaration') {
			if (s.kind !== 'let' && s.kind !== 'const')
				throw new AuditError('Only let and const are emitted', s.start);
			for (const d of s.declarations as AnyNode[]) scope.declare(this.binding(d.id as AnyNode));
		}
	}

	/** A declared name: a plain identifier (no destructuring) that matches the mangling. */
	private binding(id: AnyNode): string {
		if (id.type !== 'Identifier') throw new AuditError('Destructuring is not emitted', id.start);
		const name = id.name as string;
		if (!isAllowedIdentifier(name))
			throw new AuditError(`Identifier ${name} is not allowed`, id.start);
		return name;
	}

	private node(n: AnyNode | null | undefined, scope: Scope): void {
		if (!n) return;
		switch (n.type) {
			case 'Identifier':
				return this.reference(n, scope);
			case 'Literal':
				if (n.regex) throw new AuditError('Regular expressions are not allowed', n.start);
				return;
			case 'BlockStatement':
				return this.statements(n.body as AnyNode[], new Scope(scope));
			case 'VariableDeclaration':
				for (const d of n.declarations as AnyNode[]) this.node(d.init as AnyNode | null, scope);
				return;
			case 'FunctionDeclaration':
			case 'ArrowFunctionExpression':
				return this.fn(n, scope);
			case 'LabeledStatement':
			case 'BreakStatement':
			case 'ContinueStatement':
				// Labels have their own namespace; only a labelled body is code.
				if (n.label) this.binding(n.label as AnyNode);
				return this.node(n.body as AnyNode | undefined, scope);
			case 'CatchClause': {
				const inner = new Scope(scope);
				if (n.param) inner.declare(this.binding(n.param as AnyNode));
				return this.statements((n.body as AnyNode).body as AnyNode[], inner);
			}
			case 'SwitchStatement':
				return this.switch(n, scope);
			case 'MemberExpression':
				return this.member(n, scope);
			case 'CallExpression':
				if (n.optional) throw new AuditError('Optional calls are not allowed', n.start);
				this.node(n.callee as AnyNode, scope);
				for (const a of n.arguments as AnyNode[]) this.node(a, scope);
				return;
			case 'BinaryExpression':
				return this.operator(n, BINARY, scope);
			case 'LogicalExpression':
				return this.operator(n, LOGICAL, scope);
			case 'AssignmentExpression':
				return this.operator(n, ASSIGN, scope);
			case 'UnaryExpression':
				if (!UNARY.has(n.operator as string))
					throw new AuditError(`Operator ${String(n.operator)} is not allowed`, n.start);
				return this.node(n.argument as AnyNode, scope);
			case 'UpdateExpression':
				return this.node(n.argument as AnyNode, scope);
			default:
				if (!PLAIN.has(n.type)) throw new AuditError(`${n.type} is not allowed`, n.start);
				return this.children(n, scope);
		}
	}

	private reference(n: AnyNode, scope: Scope): void {
		const name = n.name as string;
		if (name === '$') return;
		if (!isAllowedIdentifier(name))
			throw new AuditError(`Identifier ${name} is not allowed`, n.start);
		if (!scope.has(name))
			throw new AuditError(`Identifier ${name} is used but never declared`, n.start);
	}

	private member(n: AnyNode, scope: Scope): void {
		if (n.computed) throw new AuditError('Computed member access is not allowed', n.start);
		if (n.optional) throw new AuditError('Optional chaining is not allowed', n.start);
		const p = n.property as AnyNode;
		if (p.type !== 'Identifier') throw new AuditError('Private names are not allowed', p.start);
		const name = p.name as string;
		if (!isAllowedProperty(name)) throw new AuditError(`Property ${name} is not allowed`, p.start);
		this.node(n.object as AnyNode, scope);
	}

	private operator(n: AnyNode, allowed: ReadonlySet<string>, scope: Scope): void {
		if (!allowed.has(n.operator as string))
			throw new AuditError(`Operator ${String(n.operator)} is not allowed`, n.start);
		this.node(n.left as AnyNode, scope);
		this.node(n.right as AnyNode, scope);
	}

	/** The cases of a switch share one block scope. */
	private switch(n: AnyNode, scope: Scope): void {
		this.node(n.discriminant as AnyNode, scope);
		const inner = new Scope(scope);
		const cases = n.cases as AnyNode[];
		for (const c of cases) for (const s of c.consequent as AnyNode[]) this.hoist(s, inner);
		for (const c of cases) {
			this.node(c.test as AnyNode | null, inner);
			for (const s of c.consequent as AnyNode[]) this.node(s, inner);
		}
	}

	private fn(n: AnyNode, scope: Scope): void {
		if (n.generator) throw new AuditError('Generators are not emitted', n.start);
		const inner = new Scope(scope);
		for (const p of n.params as AnyNode[]) {
			inner.declare(this.binding(p.type === 'RestElement' ? (p.argument as AnyNode) : p));
		}
		const body = n.body as AnyNode;
		if (body.type === 'BlockStatement') this.statements(body.body as AnyNode[], inner);
		else this.node(body, inner);
	}

	/** Walks every child node of an allowed node. */
	private children(n: AnyNode, scope: Scope): void {
		for (const [key, v] of Object.entries(n)) {
			if (key === 'start' || key === 'end') continue;
			if (Array.isArray(v)) for (const c of v) this.child(c, scope);
			else this.child(v, scope);
		}
	}

	private child(v: unknown, scope: Scope): void {
		if (v !== null && typeof v === 'object' && typeof (v as { type?: unknown }).type === 'string')
			this.node(v as AnyNode, scope);
	}
}
