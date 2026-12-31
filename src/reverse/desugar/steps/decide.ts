// Which generators are written as an object that steps through them. One that ends, and whose
// caller takes all its values with nothing in between that could tell, is a function that collects
// them: simpler to read, and the same.
import type * as B from '@babel/types';
import { declared, type HandFile } from '../files';
import { bindsThis, find, isFunction, keyName, rewrite } from '../rewrite';
import { EffectReader } from './effects';
import {
	isGenerator,
	isYield,
	ownNodes,
	type GeneratorNode,
	type Model,
	type Source,
} from './model';

const isLoop = (n: B.Node): n is B.Loop =>
	/^(?:For|ForOf|ForIn|While|DoWhile)Statement$/.test(n.type);

const ENDLESS = new Set(['Infinity', 'MAX_SAFE_INTEGER', 'MAX_VALUE', 'POSITIVE_INFINITY']);

/** Records every generator of the project. */
export function findGenerators(model: Model): void {
	for (const file of model.project.files) {
		const visit = (n: B.Node, owner: B.ClassDeclaration | null): void => {
			if (isGenerator(n))
				model.add({ file, node: n, className: '', lazy: false, closes: closes(n), owner });
		};
		for (const s of file.program.body) {
			const d = declared(s);
			const cls = d.type === 'ClassDeclaration' ? d : null;
			visit(d, null);
			rewrite(d, (n, parent) => visit(n, cls && parent === cls.body ? cls : null));
		}
	}
}

/** Whether a generator has a `finally` around a `yield`, which runs when its caller leaves it. */
export const closes = (f: GeneratorNode): boolean =>
	ownNodes(f, (n): n is B.TryStatement => n.type === 'TryStatement').some(
		(t) => !!t.finalizer && ownNodes(t, isYield).length > 0,
	);

export class Decision {
	private readonly effects: EffectReader;
	private readonly parents = new Map<B.Node, B.Node>();
	private readonly endless: boolean;

	constructor(private readonly model: Model) {
		this.effects = new EffectReader(model);
		let endless = false;
		for (const { program } of model.project.files)
			rewrite(program, (n, parent) => {
				if (parent) this.parents.set(n, parent);
				if (n.type === 'Identifier' && ENDLESS.has(n.name)) endless = true;
				// (Infinity is the largest number VBA has by now.)
				if (n.type === 'NumericLiteral' && n.value > Number.MAX_SAFE_INTEGER) endless = true;
			});
		this.endless = endless;
	}

	run(): void {
		const generators = this.model.sources.filter((s) => s.node);
		for (const s of generators) s.lazy = this.steps(s) || this.told(s);
		// One that takes its values from another one steps when that one does.
		for (let again = true; again;) {
			again = false;
			for (const s of generators)
				if (!s.lazy && this.follows(s)) {
					s.lazy = true;
					again = true;
				}
		}
	}

	/** Whether the generator itself needs to stop at each `yield`. */
	private steps({ node, file }: Source): boolean {
		const f = node as GeneratorNode;
		const statements = new Set<B.Node>(
			ownNodes(f, (n): n is B.ExpressionStatement => n.type === 'ExpressionStatement').map(
				(s) => s.expression,
			),
		);
		const yields = ownNodes(f, isYield);
		if (!yields.every((y) => statements.has(y))) return true;
		const holds = (n: B.Node): boolean => ownNodes(n, isYield).length > 0;
		if (
			ownNodes(f, isLoop).some(
				(l) =>
					holds(l) &&
					(l.type === 'WhileStatement' ||
						l.type === 'DoWhileStatement' ||
						(l.type === 'ForStatement' && (!l.test || !l.update || this.endless))),
			)
		)
			return true;
		if (
			ownNodes(f, (n): n is B.Statement => n.type === 'TryStatement').some(holds) ||
			ownNodes(f, (n): n is B.Statement => n.type === 'ThrowStatement').length > 0
		)
			return true;
		const { writes, unknown, shows } = this.effects.of(file, f);
		return unknown || shows || writes.size > 0;
	}

	/** Whether some use of the generator can tell that it has run to its end. */
	private told(s: Source): boolean {
		if (this.isHanded(s.node as B.Node)) return true;
		const reads = this.effects.reads(s.file, s.node as B.Node);
		return this.calls(s).some(({ file, node }) => {
			if (node.type !== 'CallExpression') return true;
			for (const a of node.arguments)
				for (const i of find(a, (n): n is B.Identifier => n.type === 'Identifier'))
					reads.add(i.name);
			return this.tells(file, node, reads);
		});
	}

	/** Whether a generator is a value from the start (`new Seq(function* () {...})`), which anything calls. */
	private isHanded(f: B.Node): boolean {
		if (f.type !== 'FunctionExpression') return false;
		const parent = this.parents.get(f);
		return (
			parent?.type !== 'VariableDeclarator' &&
			!(parent?.type === 'CallExpression' && parent.callee === f)
		);
	}

	/** Every call of a generator; a use that is no call stands for itself. */
	private calls(s: Source): { file: HandFile; node: B.Node }[] {
		const { files } = this.model.project;
		const f = s.node as GeneratorNode;
		const key = f.type === 'ClassMethod' || f.type === 'ObjectMethod' ? keyName(f) : null;
		if (key !== null) {
			const { iterate, iterateAsync } = this.model.names;
			const out = files.flatMap((file) =>
				find(
					file.program,
					(n): n is B.MemberExpression =>
						n.type === 'MemberExpression' &&
						((n.property.type === 'Identifier' && !n.computed && n.property.name === key) ||
							(n.property.type === 'PrivateName' && n.property.id.name === key)),
				).map((node) => ({ file, node: this.called(node) })),
			);
			if (key !== iterate && key !== iterateAsync) return out;
			// `for (const x of tree)` calls it unseen.
			return [
				...out,
				...files.flatMap((file) =>
					find(file.program, (n): n is B.ForOfStatement => n.type === 'ForOfStatement')
						.filter((n) => this.model.kinds.of(file, n.right)?.is === 'iterable')
						.map((n) => ({ file, node: n.right as B.Node }))
						.filter(({ node }) => this.tells(file, node, this.effects.reads(s.file, f)))
						.map(({ node }) => ({ file, node: { ...node, type: 'ThisExpression' } as B.Node })),
				),
			];
		}
		return files.flatMap((file) => {
			const names = this.model.scope(file);
			return find(file.program, (n): n is B.Identifier => n.type === 'Identifier').flatMap((id) => {
				const b = names.of(id);
				const at = b && this.model.declaration(file, b)?.binding;
				const declares = at?.node.type === 'VariableDeclarator' ? at.node.init : at?.node;
				if (!at || declares !== f) return [];
				const parent = this.parents.get(id);
				// The declaration itself, and an import or export of it, are no use.
				if (!parent || parent === f || parent === at.node || /Specifier$/.test(parent.type))
					return [];
				return [{ file, node: this.called(id) }];
			});
		});
	}

	private called(callee: B.Node): B.Node {
		const parent = this.parents.get(callee);
		return parent?.type === 'CallExpression' && parent.callee === callee ? parent : callee;
	}

	/** Whether what is done with the values of `e` can tell when they were made. */
	private tells(file: HandFile, e: B.Node, reads: ReadonlySet<string>): boolean {
		const parent = this.parents.get(e);
		switch (parent?.type) {
			case 'AwaitExpression':
			case 'ParenthesizedExpression':
			case 'TSNonNullExpression':
				return this.tells(file, parent, reads);
			case 'SpreadElement':
				return false;
			case 'YieldExpression': {
				const at = this.parents.get(parent);
				return !parent.delegate || at?.type !== 'ExpressionStatement';
			}
			case 'ForOfStatement': {
				if (parent.right !== e) return true;
				const { writes, unknown } = this.effects.of(file, parent.body);
				return unknown || [...writes].some((w) => reads.has(w));
			}
			case 'NewExpression':
				return parent.callee.type !== 'Identifier' || !/^(?:Set|Map)$/.test(parent.callee.name);
			case 'CallExpression': {
				const { callee } = parent;
				return !(
					callee.type === 'MemberExpression' &&
					callee.object.type === 'Identifier' &&
					callee.object.name === 'Array' &&
					callee.property.type === 'Identifier' &&
					callee.property.name === 'from' &&
					parent.arguments[0] === e
				);
			}
			case 'VariableDeclarator': {
				if (parent.id.type === 'ArrayPattern') return false;
				if (parent.id.type !== 'Identifier') return true;
				const b = this.model.scope(file).of(parent.id);
				const [only, ...more] = b?.uses ?? [];
				if (!b || !only || more.length || only.write || only.fns[0] !== (b.fn ?? undefined))
					return true;
				return this.loopAround(only.id) !== b.loop || this.tells(file, only.id, reads);
			}
			default:
				return true;
		}
	}

	private loopAround(n: B.Node): B.Node | null {
		let child = n;
		for (let at = this.parents.get(n); at && !isFunction(at); at = this.parents.get(at)) {
			// The list of `for (const x of it)` is read once, before the loop.
			if (isLoop(at) && !(at.type === 'ForOfStatement' && at.right === child)) return at;
			child = at;
		}
		return null;
	}

	/** Whether a generator loops over, or gives, the values of one that steps. */
	private follows({ node, file }: Source): boolean {
		const taken = [
			...ownNodes(node as B.Node, isYield).flatMap((y) =>
				y.delegate && y.argument ? [y.argument] : [],
			),
			...ownNodes(node as B.Node, (n): n is B.ForOfStatement => n.type === 'ForOfStatement').map(
				(l) => l.right,
			),
		];
		return taken.some((e) => {
			const k = this.model.kinds.of(file, e);
			if (k?.is === 'steps') return true;
			if (k?.is === 'iterable') return this.model.iteratesLazily(k.cls);
			return k?.is === 'maybe' && this.model.active;
		});
	}
}

/** Whether a generator uses the `this` of its call. */
export function usesThis(f: B.Node): boolean {
	let found = false;
	rewrite(f, (n) => {
		if (bindsThis(n)) return false;
		if (n.type === 'ThisExpression' || n.type === 'Super') found = true;
		return undefined;
	});
	return found;
}
