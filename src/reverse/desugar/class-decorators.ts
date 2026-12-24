// Class decorators: what one does to the class when it is made, and the class it gives back in the
// place of it.
import type * as B from '@babel/types';
import { NoForm, type Specialised } from './decorator-function';
import { declared, type ClassPlace, type Project } from './files';
import { bindsThis, copyOf, id, rewrite, run } from './rewrite';

export class ClassDecorators {
	constructor(private readonly project: Project) {}

	/** What a class decorator does, without `Object.seal(target)`, which says nothing in VBA. */
	withoutSeal(c: ClassPlace, from: Specialised): B.Statement[] {
		const isTarget = (n: B.Node): boolean =>
			from.isTarget(n) || (n.type === 'MemberExpression' && isTarget(n.object));
		const out = from.applied.filter((s) => {
			const e = s.type === 'ExpressionStatement' ? s.expression : null;
			return !(
				e?.type === 'CallExpression' &&
				e.callee.type === 'MemberExpression' &&
				e.callee.object.type === 'Identifier' &&
				e.callee.object.name === 'Object' &&
				e.callee.property.type === 'Identifier' &&
				/^(?:seal|freeze|preventExtensions)$/.test(e.callee.property.name) &&
				e.arguments[0] &&
				isTarget(e.arguments[0])
			);
		});
		for (const f of from.initializers)
			out.push(...(f.body.type === 'BlockStatement' ? f.body.body : [run(f.body)]));
		// What is left of it is a use of the class by its name.
		for (const s of out)
			rewrite({ type: 'File', s } as unknown as B.Node, (n) => {
				if (bindsThis(n)) return false;
				return from.isTarget(n) || n.type === 'ThisExpression' ? id(c.name) : undefined;
			});
		return out;
	}

	/** `return class extends target { ... }`: the class of that name, which extends the one here. */
	replace(c: ClassPlace, from: Specialised, at: B.Decorator): void {
		const { gives } = from;
		if (!gives || from.isTarget(gives)) return;
		if (gives.type !== 'ClassExpression' || !gives.superClass || !from.isTarget(gives.superClass))
			throw new NoForm(
				at,
				'what it gives back is not a class that extends the one decorated: return class extends target',
			);
		const name = this.project.names.fresh(`${c.name}Original`);
		const { program } = c.file;
		const s = program.body.find((x) => declared(x) === c.node) as B.Statement;
		const made = gives.body;
		const maker = made.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
		const base = this.constructorOf(c);
		if (maker) this.passed(maker, base);
		// The new class takes the place of the name; statics stay reachable through what it extends.
		const inner = { ...c.node, id: id(name), decorators: null } as B.ClassDeclaration;
		rewrite(inner.body, () => undefined);
		c.node.body = made;
		c.node.superClass = id(name);
		c.node.superTypeParameters = null;
		c.node.implements = [];
		c.node.abstract = false;
		program.body.splice(program.body.indexOf(s), 0, inner);
	}

	private constructorOf(c: ClassPlace): B.ClassMethod | undefined {
		const classes = new Map(this.project.classes().map((x) => [x.name, x.node]));
		for (let at: B.ClassDeclaration | undefined = c.node, i = 0; at && i < 100; i++) {
			const own = at.body.body.find(
				(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
			);
			if (own) return own;
			const base: B.Node | null | undefined = at.superClass;
			at = base?.type === 'Identifier' ? classes.get(base.name) : undefined;
		}
		return undefined;
	}

	/** `constructor(...args) { super(...args); }`: the parameters of the class that is extended. */
	private passed(maker: B.ClassMethod, base: B.ClassMethod | undefined): void {
		const last = maker.params.at(-1);
		if (last?.type !== 'RestElement' || last.argument.type !== 'Identifier') return;
		const rest = last.argument.name;
		const from = maker.params.length - 1;
		const params = (base?.params ?? []).slice(from).map((p) => {
			const own = copyOf(p.type === 'TSParameterProperty' ? p.parameter : p);
			const inner = own.type === 'AssignmentPattern' ? own.left : own;
			if (inner.type === 'Identifier') inner.name = this.project.names.fresh(inner.name);
			return own;
		});
		const names = params.map((p) =>
			id(((p.type === 'AssignmentPattern' ? p.left : p) as B.Identifier).name),
		);
		maker.params.splice(from, 1, ...params);
		let isRead = false;
		rewrite(maker.body, (n) => {
			const args = (n as { arguments?: B.CallExpression['arguments'] }).arguments;
			if (args)
				(n as { arguments?: unknown }).arguments = args.flatMap((a) =>
					a.type === 'SpreadElement' && a.argument.type === 'Identifier' && a.argument.name === rest
						? copyOf(names)
						: [a],
				);
			if (n.type === 'Identifier' && n.name === rest) isRead = true;
		});
		if (!isRead) return;
		const list = { type: 'ArrayExpression', elements: names } as unknown as B.ArrayExpression;
		const at = maker.body.body.findIndex(
			(s) =>
				s.type === 'ExpressionStatement' &&
				s.expression.type === 'CallExpression' &&
				s.expression.callee.type === 'Super',
		);
		maker.body.body.splice(at + 1, 0, {
			type: 'VariableDeclaration',
			kind: 'const',
			declarations: [{ type: 'VariableDeclarator', id: id(rest), init: list }],
		} as unknown as B.VariableDeclaration);
	}
}
