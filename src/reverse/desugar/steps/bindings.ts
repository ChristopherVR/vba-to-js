// What each name of a file stands for, by TypeScript's block scoping: the declaration, the function
// and the loop around it, and every use. The passes that move a local (into a field of the object
// that steps through a generator, say) go by it.
import type * as B from '@babel/types';
import { isFunction, isNode } from '../rewrite';

type Any = B.Node & Record<string, unknown>;

export interface Binding {
	readonly name: string;
	readonly kind: 'variable' | 'parameter' | 'function' | 'class' | 'import' | 'other';
	/** The declarator, function, class, parameter or import specifier. */
	readonly node: B.Node;
	/** The function around the declaration (null: the module). */
	readonly fn: B.Node | null;
	/** The innermost loop of `fn` around the declaration. */
	readonly loop: B.Node | null;
	/** Whether the header of `loop` declares it (`for (let i ...)`). */
	readonly header: boolean;
	/** Every use, the declaring identifier not included. */
	readonly uses: Use[];
}

export interface Use {
	readonly id: B.Identifier;
	readonly parent: B.Node;
	/** Whether the use gives it another value, and whether the header of its loop does. */
	readonly write: 'body' | 'header' | null;
	/** The functions around the use, innermost first. */
	readonly fns: readonly B.Node[];
}

const LOOP = /^(?:For|ForOf|ForIn|While|DoWhile)Statement$/;
/** TypeScript nodes that hold an expression; the others are types. */
const HOLDS = new Set([
	...['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion'],
	...['TSParameterProperty', 'TSInstantiationExpression', 'TSExportAssignment'],
]);
const NOT_WALKED = new Set([
	...['loc', 'from', 'extra', 'leadingComments', 'trailingComments', 'innerComments'],
	...['typeAnnotation', 'typeParameters', 'returnType', 'superTypeParameters', 'implements'],
	...['label', 'meta'],
]);

/** The identifiers a pattern declares. */
export function patternNames(p: B.Node | null | undefined): B.Identifier[] {
	switch (p?.type) {
		case 'Identifier':
			return [p];
		case 'AssignmentPattern':
			return patternNames(p.left);
		case 'RestElement':
			return patternNames(p.argument);
		case 'TSParameterProperty':
			return patternNames(p.parameter);
		case 'ArrayPattern':
			return p.elements.flatMap(patternNames);
		case 'ObjectPattern':
			return p.properties.flatMap((x) =>
				patternNames(x.type === 'RestElement' ? x : (x.value as B.Node)),
			);
		default:
			return [];
	}
}

interface Scope {
	readonly names: Map<string, Binding>;
	readonly parent: Scope | null;
	readonly fns: readonly B.Node[];
	readonly loop: B.Node | null;
}

const declarationOf = (s: B.Node): B.Node =>
	(s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') && s.declaration
		? s.declaration
		: s;

export class Bindings {
	private readonly byUse = new Map<B.Node, Binding>();
	private readonly byDeclaration = new Map<B.Node, Binding>();
	/** What the outermost scope declares. */
	readonly top: ReadonlyMap<string, Binding>;
	/** The names used that nothing in `root` declares. */
	readonly free = new Set<string>();

	constructor(root: B.Node) {
		const scope: Scope = { names: new Map(), parent: null, fns: [], loop: null };
		this.top = scope.names;
		if (root.type === 'Program') {
			this.vars(root, scope);
			this.block(root.body, scope);
		} else this.walk(root, null, '', scope, null);
	}

	/** The binding an identifier uses or declares. */
	of(id: B.Node): Binding | undefined {
		return this.byUse.get(id) ?? this.byDeclaration.get(id);
	}

	all(): Iterable<Binding> {
		return new Set(this.byDeclaration.values());
	}

	private declare(
		scope: Scope,
		id: B.Identifier,
		kind: Binding['kind'],
		node: B.Node,
		header = false,
	): void {
		const known = scope.names.get(id.name);
		// `var x` again, or a parameter declared again, is the same variable.
		if (known && kind === 'variable') {
			this.byDeclaration.set(id, known);
			return;
		}
		const { fns, loop } = scope;
		const b: Binding = {
			...{ name: id.name, kind, node, header, loop },
			fn: fns[0] ?? null,
			uses: [],
		};
		scope.names.set(id.name, b);
		this.byDeclaration.set(id, b);
	}

	private inner(scope: Scope, loop: B.Node | null = scope.loop): Scope {
		return { names: new Map(), parent: scope, fns: scope.fns, loop };
	}

	private block(body: readonly B.Node[], scope: Scope): void {
		for (const s of body) this.hoist(s, scope);
		for (const s of body) this.walk(s, null, 'body', scope, null);
	}

	private hoist(s: B.Node, scope: Scope): void {
		const d = declarationOf(s);
		if (d.type === 'VariableDeclaration' && d.kind !== 'var') this.variables(d, scope);
		else if (d.type === 'FunctionDeclaration' && d.id) this.declare(scope, d.id, 'function', d);
		else if (d.type === 'ClassDeclaration' && d.id) this.declare(scope, d.id, 'class', d);
		else if (d.type === 'TSEnumDeclaration') this.declare(scope, d.id, 'other', d);
		else if (d.type === 'ImportDeclaration')
			for (const x of d.specifiers) this.declare(scope, x.local, 'import', x);
	}

	private variables(d: B.VariableDeclaration, scope: Scope, header = false): void {
		for (const v of d.declarations)
			for (const id of patternNames(v.id)) this.declare(scope, id, 'variable', v, header);
	}

	/** The `var` declarations of a function, wherever they stand in it. */
	private vars(n: B.Node, scope: Scope): void {
		each(n, (child) => {
			if (isFunction(child) || child.type === 'ClassBody') return;
			if (child.type === 'VariableDeclaration' && child.kind === 'var')
				this.variables(child, scope);
			this.vars(child, scope);
		});
	}

	private walk(
		n: B.Node,
		parent: B.Node | null,
		key: string,
		scope: Scope,
		update: B.Node | null,
	): void {
		if (n.type.startsWith('TS') && !HOLDS.has(n.type)) return;
		if (isFunction(n)) return this.function(n, scope);
		const into = (at: Scope, skip: readonly string[] = []): void =>
			each(n, (child, k) => {
				if (!skip.includes(k)) this.walk(child, n, k, at, update);
			});
		if (n.type === 'Identifier') {
			this.use(n, parent, key, scope, update);
			return;
		}
		if (n.type === 'BlockStatement' || n.type === 'StaticBlock')
			return this.block(n.body, this.inner(scope));
		if (n.type === 'SwitchStatement') {
			this.walk(n.discriminant, n, 'discriminant', scope, update);
			const inside = this.inner(scope);
			for (const c of n.cases) for (const s of c.consequent) this.hoist(s, inside);
			for (const c of n.cases) this.walk(c, n, 'cases', inside, update);
			return;
		}
		if (n.type === 'CatchClause') {
			const inside = this.inner(scope);
			for (const id of patternNames(n.param)) this.declare(inside, id, 'variable', n);
			return into(inside);
		}
		if (n.type === 'ClassExpression' && n.id) {
			const inside = this.inner(scope);
			this.declare(inside, n.id, 'class', n);
			return into(inside, ['id']);
		}
		if (LOOP.test(n.type)) {
			const inside = this.inner(scope, n);
			const head = n.type === 'ForStatement' ? n.init : (n as B.ForOfStatement).left;
			if (head?.type === 'VariableDeclaration' && head.kind !== 'var')
				this.variables(head, inside, true);
			each(n, (child, k) =>
				// `for (const x of x)` reads the outer one only in code that fails.
				this.walk(child, n, k, k === 'right' ? scope : inside, k === 'update' ? n : update),
			);
			return;
		}
		if (n.type === 'ObjectPattern') {
			for (const p of n.properties) {
				if (p.type === 'RestElement') this.walk(p, n, 'properties', scope, update);
				else {
					if (p.computed) this.walk(p.key, p, 'computed', scope, update);
					this.walk(p.value, n, 'value', scope, update);
				}
			}
			return;
		}
		if (n.type === 'ExportSpecifier' || n.type === 'ImportSpecifier') return;
		into(scope);
	}

	private function(f: B.Function, scope: Scope): void {
		const own: Scope = { names: new Map(), parent: scope, fns: [f, ...scope.fns], loop: null };
		if (f.type === 'FunctionExpression' && f.id) this.declare(own, f.id, 'function', f);
		for (const p of f.params)
			for (const id of patternNames(p)) this.declare(own, id, 'parameter', p);
		this.vars(f.body, own);
		if ('key' in f && f.key && (f as B.ObjectMethod).computed)
			this.walk(f.key, f, 'key', scope, null);
		for (const p of f.params) this.walk(p, f, 'params', own, null);
		if (f.body.type === 'BlockStatement') this.block(f.body.body, own);
		else this.walk(f.body, f, 'body', own, null);
	}

	private use(
		id: B.Identifier,
		parent: B.Node | null,
		key: string,
		scope: Scope,
		update: B.Node | null,
	): void {
		if (this.byDeclaration.has(id)) return;
		const computed = (parent as { computed?: boolean } | null)?.computed;
		if ((key === 'property' || key === 'key') && !computed) return;
		if (key === 'id' && parent && /^(?:Class|Function)/.test(parent.type)) return;
		let at: Scope | null = scope;
		while (at && !at.names.has(id.name)) at = at.parent;
		const b = at?.names.get(id.name);
		if (!b) {
			this.free.add(id.name);
			return;
		}
		this.byUse.set(id, b);
		const write = writes(parent, key) ? (update && update === b.loop ? 'header' : 'body') : null;
		b.uses.push({ id, parent: parent ?? id, write, fns: scope.fns });
	}
}

/** Whether an identifier in this place is given a value. */
function writes(parent: B.Node | null, key: string): boolean {
	switch (parent?.type) {
		case 'AssignmentExpression':
		case 'ForOfStatement':
		case 'ForInStatement':
			return key === 'left';
		case 'UpdateExpression':
			return true;
		// Patterns: a declaration's are not uses, so these are targets of an assignment.
		case 'ArrayPattern':
		case 'RestElement':
			return true;
		case 'ObjectPattern':
			return key === 'value';
		case 'AssignmentPattern':
			return key === 'left';
		default:
			return false;
	}
}

function each(n: B.Node, visit: (child: B.Node, key: string) => void): void {
	for (const [key, value] of Object.entries(n as Any)) {
		if (NOT_WALKED.has(key) || typeof value !== 'object' || value === null) continue;
		if (Array.isArray(value)) {
			for (const x of value) if (isNode(x)) visit(x, key);
		} else if (isNode(value)) visit(value, key);
	}
}
