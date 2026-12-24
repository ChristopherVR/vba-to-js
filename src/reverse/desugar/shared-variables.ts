// A variable that an object literal's methods share with the function around them. VBA has no
// closures, so the variable lives in an object of a small class of its own with one field, `value`:
// the function and the literal's class both hold that object, and each sees what the other stores.
// `let n = 0` is `const nShared = new SharedNumber(); nShared.value = 0`, and `n` is `nShared.value`.
import type * as B from '@babel/types';
import type { Binding, CaptureAnalysis } from '../substitutes/capture';
import { ANY, annotate, annotationOf, isAny, isArrayType, valueType } from './annotations';
import type { Project } from './files';
import { block, find, giveBack, id, member, rewrite, run, store, variable } from './rewrite';

const CHANGING = new Set([
	...['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'],
]);

const NAMES: Readonly<Record<string, string>> = {
	TSNumberKeyword: 'SharedNumber',
	TSStringKeyword: 'SharedText',
	TSBooleanKeyword: 'SharedBoolean',
	TSArrayType: 'SharedList',
};

type Loop = B.ForStatement | B.ForInStatement | B.ForOfStatement;

/** The declarator, loop header or function that declares a binding. */
interface Home {
	readonly declarator?: B.VariableDeclarator;
	readonly statement?: B.VariableDeclaration;
	/** The statements the declaration stands in. */
	readonly list?: B.Statement[];
	readonly loop?: Loop;
	readonly handler?: B.CatchClause;
}

const isLoop = (n: B.Node): n is Loop => /^For(?:In|Of)?Statement$/.test(n.type);

export class SharedVariables {
	/** Type, as text, to the class of a variable of that type. */
	private readonly classes = new Map<string, string>();

	constructor(
		private readonly project: Project,
		/** The classes the pass makes. */
		private readonly out: B.Statement[],
	) {}

	/** The type of a captured variable, from its annotation or its initial value. */
	typeOf(b: Binding, a: CaptureAnalysis, root: B.Node, depth = 0): B.TSType | null {
		if (b.callable) return valueType({ type: 'ArrowFunctionExpression' } as B.Node, this.project);
		const own = annotationOf(b.id);
		const { declarator, loop } = this.home(b, root);
		if (!own && loop?.type === 'ForOfStatement') {
			const list = loop.right.type === 'Identifier' ? a.references.get(loop.right) : undefined;
			const t =
				list && depth < 10
					? this.typeOf(list, a, root, depth + 1)
					: valueType(loop.right, this.project);
			return t?.type === 'TSArrayType' && declarator?.id === b.id ? t.elementType : null;
		}
		const init = declarator?.id === b.id ? declarator.init : null;
		const from = init?.type === 'Identifier' ? a.references.get(init) : undefined;
		if (!own && from && depth < 10) return this.typeOf(from, a, root, depth + 1);
		return own ?? valueType(init, this.project);
	}

	/**
	 * Whether what `b` holds changes once the literal's class has taken it: another value is stored,
	 * or an array (which VBA copies) gets another item. `made` is where the literal stands.
	 */
	changes(b: Binding, a: CaptureAnalysis, root: B.Node, made: number): boolean {
		const { declarator, loop } = this.home(b, root);
		const uses = this.uses(b, a);
		// A turn of `for (let i ...)` has an `i` of its own, which the update of the next turn is not.
		const header = loop?.type === 'ForStatement' ? loop.update : null;
		if (header)
			for (const i of find(header, (n): n is B.Identifier => n.type === 'Identifier'))
				uses.delete(i);
		const late = declarator && !b.callable && place(b.id) > made;
		return !!late || written(root, uses);
	}

	/** Puts the variable in an object; the name of the variable that holds it, or null. */
	share(b: Binding, a: CaptureAnalysis, root: B.Node, made: number): string | null {
		const home = this.home(b, root);
		const uses = this.uses(b, a);
		const { declarator, statement, list, loop, handler } = home;
		const box = this.project.names.fresh(`${b.name}Shared`);
		const create = variable('const', box, {
			type: 'NewExpression',
			callee: id(this.classOf(this.typeOf(b, a, root))),
			arguments: [],
		} as unknown as B.NewExpression);
		const take = [create, run(store(member(id(box), 'value'), id(b.name)))];
		if (loop) {
			const jumps = find(
				loop.body,
				(n): n is B.ContinueStatement => n.type === 'ContinueStatement',
			);
			if (loop.type === 'ForStatement' && jumps.length) return null;
			const body = loop.body.type === 'BlockStatement' ? loop.body : block([loop.body]);
			loop.body = body;
			const inside = new Set(find(body, (n): n is B.Identifier => n.type === 'Identifier'));
			for (const i of uses) if (!inside.has(i)) uses.delete(i);
			this.replace(root, uses, box);
			body.body.unshift(...take);
			// The next turn goes on from what this one leaves in the counter.
			if (loop.type === 'ForStatement')
				body.body.push(run(store(id(b.name), member(id(box), 'value'))));
			return box;
		}
		if (declarator && statement && list) {
			const at = list.indexOf(statement);
			const early = place(b.id) > made || statement.kind === 'var';
			if (declarator.id.type !== 'Identifier') {
				if (early) return null;
				this.replace(root, uses, box);
				list.splice(at + 1, 0, ...take);
				return box;
			}
			// `var` in a loop is the function's one variable; it is made where the function starts.
			const start = statement.kind === 'var' ? bodyOf(b.fn as B.Function) : list;
			this.replace(root, uses, box);
			const n = statement.declarations.indexOf(declarator);
			const part = (declarations: B.VariableDeclarator[]): B.Statement[] =>
				declarations.length ? [{ ...statement, declarations }] : [];
			const init = declarator.init
				? [
						Object.assign(run(store(member(id(box), 'value'), declarator.init)), {
							loc: declarator.loc,
						}),
					]
				: [];
			list.splice(
				at,
				1,
				...part(statement.declarations.slice(0, n)),
				...(early ? [] : [create]),
				...init,
				...part(statement.declarations.slice(n + 1)),
			);
			if (early) start.unshift(create);
			return box;
		}
		if (declarator) return null;
		// A parameter, or what a catch caught.
		this.replace(root, uses, box);
		(handler ? handler.body.body : bodyOf(b.fn as B.Function)).unshift(...take);
		return box;
	}

	private uses(b: Binding, a: CaptureAnalysis): Set<B.Identifier> {
		return new Set([...a.references].flatMap(([use, to]) => (to === b ? [use] : [])));
	}

	private replace(root: B.Node, uses: ReadonlySet<B.Identifier>, box: string): void {
		rewrite({ type: 'File', root } as unknown as B.Node, (n) => {
			if (n.type === 'ObjectProperty' && n.shorthand && uses.has(n.value as B.Identifier))
				n.shorthand = false;
			return uses.has(n as B.Identifier) ? member(id(box), 'value') : undefined;
		});
	}

	private home(b: Binding, root: B.Node): Home {
		let found: Home = {};
		const has = (p: B.Node | null | undefined): boolean =>
			find(p, (n): n is B.Identifier => n === b.id).length > 0;
		rewrite({ type: 'File', root } as unknown as B.Node, (n, parent, key) => {
			if (n.type === 'CatchClause' && has(n.param)) found = { handler: n };
			if (n.type !== 'VariableDeclaration') return;
			const declarator = n.declarations.find((d) => has(d.id));
			if (!declarator) return;
			if (parent && isLoop(parent) && key !== 'body') found = { declarator, loop: parent };
			else {
				const list = (parent as unknown as Record<string, unknown> | null)?.[key];
				found = {
					declarator,
					statement: n,
					...(Array.isArray(list) && { list: list as B.Statement[] }),
				};
			}
		});
		return found;
	}

	/** The class of a shared variable of a type. */
	private classOf(t: B.TSType | null): string {
		const type = isAny(t) ? null : t;
		const key = type ? text(type) : '';
		const known = this.classes.get(key);
		if (known) return known;
		const name = this.project.names.fresh(NAMES[type?.type ?? ''] ?? 'SharedValue');
		this.classes.set(key, name);
		this.out.push({
			type: 'ClassDeclaration',
			id: id(name),
			superClass: null,
			body: {
				type: 'ClassBody',
				body: [{ type: 'ClassProperty', key: id('value'), value: null, ...annotate(type ?? ANY) }],
			},
		} as unknown as B.ClassDeclaration);
		return name;
	}
}

/** Whether the type or a use of a variable says that it holds an array something changes. */
export function sharesArray(t: B.TSType | null, root: B.Node, uses: ReadonlySet<B.Node>): boolean {
	if (t && !isArrayType(t) && t.type !== 'TSTypeReference') return false;
	return (
		find(root, (n): n is B.Node => {
			if (n.type === 'AssignmentExpression' || n.type === 'UpdateExpression') {
				let to: B.Node = n.type === 'AssignmentExpression' ? n.left : n.argument;
				if (to.type !== 'MemberExpression') return false;
				if (!to.computed && !(to.property.type === 'Identifier' && to.property.name === 'length'))
					return false;
				while (to.type === 'MemberExpression' || to.type === 'TSNonNullExpression')
					to = to.type === 'MemberExpression' ? to.object : to.expression;
				return uses.has(to) && isArrayType(t);
			}
			return (
				n.type === 'CallExpression' &&
				n.callee.type === 'MemberExpression' &&
				uses.has(n.callee.object) &&
				n.callee.property.type === 'Identifier' &&
				CHANGING.has(n.callee.property.name)
			);
		}).length > 0
	);
}

/** Whether a variable, known by its uses, is given another value. */
function written(root: B.Node, uses: ReadonlySet<B.Node>): boolean {
	const target = (p: B.Node): boolean =>
		uses.has(p) ||
		(p.type !== 'MemberExpression' &&
			/Pattern$|^RestElement$|^ObjectProperty$|^TSNonNull/.test(p.type) &&
			find(
				p,
				(n): n is B.Node => uses.has(n),
				(n) => n.type !== 'MemberExpression',
			).length > 0);
	return (
		find(
			root,
			(n): n is B.Node =>
				(n.type === 'AssignmentExpression' && target(n.left)) ||
				(n.type === 'UpdateExpression' && target(n.argument)) ||
				((n.type === 'ForOfStatement' || n.type === 'ForInStatement') &&
					n.left.type !== 'VariableDeclaration' &&
					target(n.left)),
		).length > 0
	);
}

/** Where a node stands in the source. */
export const place = (n: B.Node): number =>
	n.loc?.start.index ?? (n as { from?: B.SourceLocation }).from?.start.index ?? n.start ?? 0;

/** The statements of a function, whose body is made a block when it is an expression. */
function bodyOf(f: B.Function): B.Statement[] {
	if (f.body.type !== 'BlockStatement') f.body = block([giveBack(f.body)]);
	return f.body.body;
}

const text = (n: unknown): string =>
	JSON.stringify(n, (key, value: unknown) =>
		/^(?:loc|from|start|end|extra|.*Comments)$/.test(key) ? undefined : value,
	);
