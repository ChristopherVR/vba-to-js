// `var`: one variable for the whole function, wherever it is declared. Where each declaration is
// used only inside its own block that says the same as `let`, and it stays as it is; else the
// variable is declared at the top of the function, and its declarations give it values.
import type * as B from '@babel/types';
import type { HandFile, Project } from './files';
import { isFunction, rewrite, run, store } from './rewrite';
import { Bindings, patternNames, type Binding } from './steps/bindings';

interface Declared {
	readonly node: B.VariableDeclaration;
	/** What a `let` in its place would be known in. */
	readonly scope: B.Node;
	readonly inLoop: boolean;
}

const LOOP = /^(?:For|ForOf|ForIn|While|DoWhile)Statement$/;
const SCOPE = /^(?:BlockStatement|Program|SwitchStatement|StaticBlock|TSModuleBlock)$/;

export function varScopes(project: Project): void {
	for (const file of project.files) inFile(file);
}

function inFile({ program }: HandFile): void {
	const parents = new Map<B.Node, B.Node>();
	const vars: B.VariableDeclaration[] = [];
	rewrite(program, (n, parent) => {
		if (parent) parents.set(n, parent);
		if (
			n.type === 'VariableDeclaration' &&
			n.kind === 'var' &&
			!(n as { declare?: boolean }).declare
		)
			vars.push(n);
	});
	if (!vars.length) return;
	const up = (n: B.Node): B.Node[] => {
		const out: B.Node[] = [];
		for (let at = parents.get(n); at; at = parents.get(at)) out.push(at);
		return out;
	};
	const bindings = new Bindings(program);
	const all = new Map<Binding, Declared[]>();
	for (const node of vars) {
		const around = up(node);
		const inside = around.slice(
			0,
			around.findIndex((n) => isFunction(n) || n === program),
		);
		const head = around[0] as B.Node;
		const scope = LOOP.test(head.type) ? head : (around.find((n) => SCOPE.test(n.type)) as B.Node);
		const d = { node, scope, inLoop: inside.some((n) => LOOP.test(n.type)) };
		for (const v of node.declarations)
			for (const name of patternNames(v.id)) {
				const b = bindings.of(name);
				if (b) all.set(b, [...(all.get(b) ?? []), d]);
			}
	}
	const moved = new Set<B.VariableDeclaration>();
	for (const [b, declared] of all) {
		const scopes = new Set(declared.map((d) => d.scope));
		const isApart =
			b.kind === 'variable' &&
			scopes.size === declared.length &&
			[...scopes].every((s) => !up(s).some((x) => scopes.has(x))) &&
			b.uses.every((u) => up(u.id).some((x) => scopes.has(x))) &&
			// (Used above its declaration it is undefined, where VBA knows no such name yet.)
			!b.uses.some((u) => declared.every((d) => (u.id.start ?? Infinity) < (d.node.start ?? 0))) &&
			!(declared.some((d) => d.inLoop) && b.uses.some((u) => u.fns[0] !== b.fn));
		if (!isApart)
			for (const d of declared)
				if (up(d.node)[0]?.type !== 'ExportNamedDeclaration') moved.add(d.node);
	}
	// A declaration of several names goes as a whole, and with it the others of those names.
	for (let size = -1; size !== moved.size;) {
		size = moved.size;
		for (const declared of all.values())
			if (declared.some((d) => moved.has(d.node))) for (const d of declared) moved.add(d.node);
	}
	const tops = new Map<B.Node, B.VariableDeclarator[]>();
	for (const [b, declared] of all) {
		if (!declared.some((d) => moved.has(d.node)) || b.kind !== 'variable') continue;
		const names = declared.flatMap((d) => d.node.declarations.flatMap((v) => patternNames(v.id)));
		const own = names.filter((n) => n.name === b.name);
		const said = own.find((n) => n.typeAnnotation) ?? own[0];
		if (!said) continue;
		const top = b.fn ? ((b.fn as B.Function).body as B.Node) : program;
		const declarator = { type: 'VariableDeclarator', id: { ...said }, init: null, loc: said.loc };
		tops.set(top, [...(tops.get(top) ?? []), declarator as unknown as B.VariableDeclarator]);
		for (const n of own) n.typeAnnotation = null;
	}
	rewrite(program, (n, parent, key) => {
		if (n.type !== 'VariableDeclaration' || !moved.has(n)) return undefined;
		if (parent && /^For(?:In|Of)Statement$/.test(parent.type) && key === 'left')
			return n.declarations[0]?.id;
		const stores = n.declarations.flatMap((v) =>
			v.init ? [{ ...store(v.id as B.LVal, v.init), loc: v.loc } as B.Expression] : [],
		);
		if (parent?.type === 'ForStatement' && key === 'init')
			return stores.length > 1
				? ({ type: 'SequenceExpression', expressions: stores } as B.SequenceExpression)
				: (stores[0] ?? ({ type: 'NumericLiteral', value: 0 } as B.NumericLiteral));
		const statements = stores.map((s) => Object.assign(run(s), { loc: n.loc }));
		if (statements.length === 1) return statements[0];
		return {
			type: 'BlockStatement',
			body: statements,
			directives: [],
		} as unknown as B.BlockStatement;
	});
	for (const [top, declarations] of tops) {
		const { body } = top as B.BlockStatement | B.Program;
		const at = body.filter((s) => s.type === 'ImportDeclaration').length;
		body.splice(at, 0, {
			...{ type: 'VariableDeclaration', kind: 'let', declarations, loc: declarations[0]?.id.loc },
		} as B.VariableDeclaration);
	}
}
