// Methods that a pattern takes out of an object: `const { add, name } = box`, `({ log }: Deps) => ...`.
// A method is no value in VBA, so its name holds a function that calls it (method-values.ts).
import type * as B from '@babel/types';
import { annotationOf } from './annotations';
import type { Project } from './files';
import type { Method, Methods } from './methods';
import { block, copyOf, giveBack, id, ifThere, keyName, member, variable } from './rewrite';
import { Signature } from './signatures';

const isPlain = (p: B.Node): p is B.ObjectProperty & { value: B.Identifier } =>
	p.type === 'ObjectProperty' && p.value.type === 'Identifier' && keyName(p) !== null;

export class MethodPatterns {
	constructor(
		private readonly project: Project,
		private readonly methods: Methods,
	) {}

	/** `const { add, name } = box` is `const add = (n) => box.add(n), { name } = box`. */
	declaration(n: B.VariableDeclaration): B.VariableDeclaration | undefined {
		const all = n.declarations.map((d) => {
			if (d.id.type !== 'ObjectPattern' || !d.init) return null;
			const t = annotationOf(d.id);
			return this.expand(d, d.id, t ? as(d.init, t) : d.init);
		});
		return all.some((d) => d)
			? {
					...n,
					declarations: all.flatMap((d, i) => d ?? [n.declarations[i] as B.VariableDeclarator]),
				}
			: undefined;
	}

	/** The declarators that stand for one with a pattern; null for one without methods. */
	private expand(
		d: B.VariableDeclarator,
		pattern: B.ObjectPattern,
		/** The value, as something whose type is known. */
		source: B.Expression,
	): B.VariableDeclarator[] | null {
		const init = d.init as B.Expression;
		const head = { type: 'VariableDeclarator', loc: d.loc };
		if (this.methods.binding(init)?.kind === 'class' && pattern.properties.every(isPlain))
			// `const { of } = Money`: what the class itself has.
			return pattern.properties.filter(isPlain).map((p) => ({
				...{ ...head, id: p.value },
				init: member(copyOf(init), keyName(p) as string),
			})) as B.VariableDeclarator[];
		const taken = pattern.properties.filter((p) => this.has(p, source));
		if (!taken.length || pattern.properties.some((p) => p.type === 'RestElement')) return null;
		const local = this.methods.isSteady(init) ? null : this.project.names.fresh('source');
		const on = (): B.Expression => (local ? id(local) : init);
		const values = taken.flatMap((p): B.VariableDeclarator[] => {
			const { value } = p as B.ObjectProperty;
			const key = keyName(p) as string;
			const from = member(source, key);
			if (value.type === 'ObjectPattern') {
				// (Its value is named once more by each method, so it gets a name too.)
				const inner = id(this.project.names.fresh(key));
				const held = { ...head, id: inner, init: member(on(), key) } as B.VariableDeclarator;
				this.methods.steady.add(inner);
				const all = this.expand({ ...d, init: inner }, value, from);
				return [held, ...(all ?? [])];
			}
			const { m, own, optional } = this.methods.of(from) as Method;
			const f = new Signature(this.project, m, own).forward(member(on(), key));
			const made = optional ? ifThere(member(on(), key), f, id('undefined')) : f;
			return [{ ...head, id: value, init: made } as B.VariableDeclarator];
		});
		pattern.properties = pattern.properties.filter((p) => !taken.includes(p));
		const { typeAnnotation } = pattern;
		return [
			...(local
				? [{ ...head, id: { ...id(local), ...(typeAnnotation && { typeAnnotation }) }, init }]
				: []),
			...values,
			...(pattern.properties.length ? [{ ...head, id: pattern, init: on() }] : []),
		] as B.VariableDeclarator[];
	}

	/** Whether a part of a pattern is a method, or is taken apart into some. */
	private has(p: B.Node, source: B.Expression): boolean {
		const name = p.type === 'ObjectProperty' ? keyName(p) : null;
		if (p.type !== 'ObjectProperty' || name === null) return false;
		const from = member(source, name);
		if (p.value.type === 'ObjectPattern') return p.value.properties.some((q) => this.has(q, from));
		return p.value.type === 'Identifier' && !!this.methods.of(from);
	}

	/** `({ log }: Deps) => ...` with a method in the pattern is a parameter with a name, taken apart inside. */
	parameters(f: B.Function): void {
		f.params.forEach((p, i) => {
			if (p.type !== 'ObjectPattern' || p.properties.some((x) => x.type === 'RestElement')) return;
			const t = annotationOf(p);
			if (!t || !p.properties.some((x) => this.has(x, as(id('_'), t)))) return;
			const name = this.project.names.fresh('given');
			const { typeAnnotation, loc } = p;
			f.params[i] = { ...id(name), typeAnnotation, loc } as B.Identifier;
			const taken = variable('const', name, id(name));
			const [d] = taken.declarations as [B.VariableDeclarator];
			d.id = p;
			this.methods.steady.add(d.init as B.Node);
			if (f.body.type !== 'BlockStatement') {
				(f as B.ArrowFunctionExpression).body = block([giveBack(f.body)]);
				(f as B.ArrowFunctionExpression).expression = false;
			}
			(f.body as B.BlockStatement).body.unshift(taken);
		});
	}
}

const as = (expression: B.Expression, typeAnnotation: B.TSType): B.Expression =>
	({ type: 'TSAsExpression', expression, typeAnnotation }) as B.Expression;
