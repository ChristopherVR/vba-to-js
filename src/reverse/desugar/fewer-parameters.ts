// `fee(): number` of a class whose base, or interface, has `fee(amount: number)`: a call through the
// base gives the argument, which VBA refuses for a procedure without that parameter. The method gets
// the parameters it leaves out, which it may be called without.
import type * as B from '@babel/types';
import type { ClassPlace, Project } from './files';
import { copyOf, find, id, keyName } from './rewrite';

type Signatures = Map<string, readonly B.Node[]>;

const longest = (out: Signatures, key: string | null, params: readonly B.Node[]): void => {
	if (key !== null && params.length > (out.get(key)?.length ?? 0)) out.set(key, params);
};

class FewerParameters {
	private readonly byName: ReadonlyMap<string, ClassPlace>;
	private readonly interfaces = new Map<string, B.TSInterfaceDeclaration>();

	constructor(
		private readonly project: Project,
		private readonly classes: readonly ClassPlace[],
	) {
		this.byName = new Map(classes.map((c) => [c.name, c]));
		for (const { program } of project.files)
			for (const d of find(
				program,
				(n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration',
			))
				this.interfaces.set(d.id.name, d);
	}

	apply(): void {
		// (The parameters of each class as they are written, before any gets more.)
		const wanted = this.classes.map(({ node }) => {
			const out: Signatures = new Map();
			this.above(node, out, 0);
			return out;
		});
		this.classes.forEach(({ node }, i) => {
			for (const m of node.body.body)
				if (m.type === 'ClassMethod' && m.kind === 'method')
					this.fill(m, wanted[i]?.get(keyName(m) ?? '') ?? []);
		});
	}

	/** The methods of the bases and interfaces of a class. */
	private above(node: ClassPlace['node'], out: Signatures, depth: number): void {
		if (depth > 20) return;
		for (const i of node.implements ?? [])
			if (i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier')
				this.signatures(i.expression.name, out, 0);
		const base =
			node.superClass?.type === 'Identifier' ? this.byName.get(node.superClass.name) : undefined;
		if (!base) return;
		for (const m of base.node.body.body)
			if ((m.type === 'ClassMethod' && m.kind === 'method') || m.type === 'TSDeclareMethod')
				longest(out, keyName(m), m.params);
		this.above(base.node, out, depth + 1);
	}

	private signatures(name: string, out: Signatures, depth: number): void {
		const d = this.interfaces.get(name);
		if (!d || depth > 8) return;
		for (const m of d.body.body)
			if (m.type === 'TSMethodSignature') longest(out, keyName(m), m.parameters);
			else if (m.type === 'TSPropertySignature') {
				const t = m.typeAnnotation?.typeAnnotation;
				if (t?.type === 'TSFunctionType') longest(out, keyName(m), t.parameters);
			}
		for (const e of d.extends ?? [])
			if (e.expression.type === 'Identifier') this.signatures(e.expression.name, out, depth + 1);
	}

	private fill(m: B.ClassMethod, wanted: readonly B.Node[]): void {
		if (m.params.length >= wanted.length || m.params.at(-1)?.type === 'RestElement') return;
		const used = new Set(
			find(m, (n): n is B.Identifier => n.type === 'Identifier').map((n) => n.name.toLowerCase()),
		);
		for (const p of wanted.slice(m.params.length)) {
			if (p.type === 'RestElement') return;
			const own = p.type === 'TSParameterProperty' ? p.parameter : p;
			const from = own.type === 'AssignmentPattern' ? own.left : own;
			const said = from.type === 'Identifier' ? from : null;
			const name =
				said && !used.has(said.name.toLowerCase())
					? said.name
					: this.project.names.fresh(said?.name ?? 'given');
			used.add(name.toLowerCase());
			const type = said?.typeAnnotation;
			m.params.push({
				...id(name),
				optional: true,
				...(type && { typeAnnotation: copyOf(type) }),
			});
		}
	}
}

/** Gives methods the parameters that the method they stand for has, and they leave out. */
export function fewerParameters(project: Project, classes: readonly ClassPlace[]): void {
	new FewerParameters(project, classes).apply();
}
