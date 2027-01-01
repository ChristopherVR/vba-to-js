// `new.target` and `this.constructor` once every class has all of its members: a class is written
// with the constructors of those it extends, so in each copy both are that very class, and what the
// code asks of them (`new.target === Shape`, `this.constructor.name`) is known here.
import type * as B from '@babel/types';
import type { ClassOrigin } from './class-origin';
import type { ClassPlace, Project } from './files';
import { bindsThis, block, find, id, isFunction, rewrite } from './rewrite';

const isNewTarget = (n: B.Node): boolean => n.type === 'MetaProperty' && n.meta.name === 'new';

const isConstructor = (n: B.Node): boolean =>
	n.type === 'MemberExpression' &&
	!n.computed &&
	n.object.type === 'ThisExpression' &&
	n.property.type === 'Identifier' &&
	n.property.name === 'constructor';

const bare = (n: B.Node): B.Node =>
	n.type === 'TSAsExpression' ||
	n.type === 'ParenthesizedExpression' ||
	n.type === 'TSNonNullExpression'
		? bare(n.expression)
		: n;

export const truth = (value: boolean): B.BooleanLiteral =>
	({ type: 'BooleanLiteral', value }) as B.BooleanLiteral;

/** `if (new.target === Shape) throw ...` in a class that is not Shape is nothing. */
export function settle(body: B.Node): void {
	// A test inside a test, and an `else if`, show once what is around them is known.
	for (let pass = 0; pass < 4; pass++) settleOnce(body);
}

function settleOnce(body: B.Node): void {
	rewrite(body, (n) => {
		if (n.type === 'LogicalExpression' && n.left.type === 'BooleanLiteral') {
			if (n.operator === '&&') return n.left.value ? n.right : n.left;
			if (n.operator === '||') return n.left.value ? n.left : n.right;
		}
		if (n.type === 'ConditionalExpression' && n.test.type === 'BooleanLiteral')
			return n.test.value ? n.consequent : n.alternate;
		const isIf = n.type === 'IfStatement' && n.test.type === 'BooleanLiteral';
		if (!isIf) return;
		const taken = (n.test as B.BooleanLiteral).value ? n.consequent : n.alternate;
		return taken ?? block([]);
	});
}

export class OwnClass {
	/** The classes by name, each with its name in TypeScript. */
	private readonly names: ReadonlyMap<string, string>;

	constructor(
		private readonly project: Project,
		private readonly classes: readonly ClassPlace[],
	) {
		this.names = new Map(
			classes.map((c) => [c.name, (c.node.body as ClassOrigin).named ?? c.name]),
		);
	}

	apply(): void {
		for (const { node, name } of this.classes) this.within(node.body, name, !!node.abstract);
		for (const { program } of this.project.files) {
			// A function that is no class is called without `new`.
			rewrite(program, (n) => {
				if (n.type === 'ClassDeclaration') return false;
				return isNewTarget(n) ? id('undefined') : undefined;
			});
			this.classNames(program);
		}
	}

	private within(body: B.ClassBody, name: string, isAbstract: boolean): void {
		for (const m of body.body) {
			const inside = (n: B.Node): boolean => n !== m && bindsThis(n);
			rewrite({ type: 'File', m } as unknown as B.Node, (n) => {
				if (inside(n)) return false;
				// No object is of an abstract class: what it would make is made by those that extend it.
				if (isAbstract && n.type === 'NewExpression' && isConstructor(bare(n.callee)))
					return { type: 'NullLiteral', loc: n.loc ?? null } as B.NullLiteral;
				if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
					const sides = [bare(n.left), bare(n.right)];
					const own = sides.findIndex((s) => isNewTarget(s) || isConstructor(s));
					const other = sides[1 - own];
					if (own < 0 || other?.type !== 'Identifier') return;
					const same = other.name === name;
					if (!same && other.name !== 'undefined' && !this.names.has(other.name)) return;
					return truth(same === n.operator.startsWith('='));
				}
				if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
					const known = isNewTarget(bare(n.test));
					if (known) n.test = truth(true);
				}
				if (isNewTarget(bare(n)) || isConstructor(bare(n))) return id(name);
			});
		}
		settle(body);
	}

	/** `Shape.name`, of a class that has no static member of that name. */
	private classNames(program: B.Program): void {
		const local = new Set(
			find(program, isFunction)
				.flatMap((f) => f.params as B.Node[])
				.flatMap((p) => (p.type === 'Identifier' ? [p.name] : [])),
		);
		rewrite(program, (n) => {
			// `new (Shape as any)()`.
			if (n.type === 'NewExpression') {
				const cls = bare(n.callee);
				if (cls !== n.callee && cls.type === 'Identifier' && this.names.has(cls.name))
					n.callee = cls;
				return;
			}
			if (n.type !== 'MemberExpression' || n.computed) return;
			const of = bare(n.object);
			if (of.type !== 'Identifier' || !this.names.has(of.name) || local.has(of.name)) return;
			if (n.property.type !== 'Identifier' || n.property.name !== 'name') return;
			return { type: 'StringLiteral', value: this.names.get(of.name) } as B.StringLiteral;
		});
	}
}
