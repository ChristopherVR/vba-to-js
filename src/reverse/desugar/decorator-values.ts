// What the names in a decorator's code stand for: a constant takes the place of the name, anything
// else is a static member of the class the decorator is on, which all of its functions share.
import type * as B from '@babel/types';
import { analyseCaptures } from '../substitutes/capture';
import { patternIds, type Binding } from '../substitutes/scopes';
import { bareOf, constantOf } from './constant-folding';
import type { Project } from './files';
import { copyOf, id, member, rewrite, typed } from './rewrite';

export class DecoratorValues {
	readonly references: ReadonlyMap<B.Identifier, Binding>;
	readonly values = new Map<B.Identifier, B.Expression>();
	/** Options objects, by the values of their properties. */
	readonly objects = new Map<B.Identifier, Map<string, B.Expression>>();
	/** The static members made. */
	readonly shared: B.ClassBody['body'] = [];

	constructor(
		private readonly project: Project,
		private readonly cls: string,
		/** The decorator, a copy of its own. */
		private readonly root: B.Node,
	) {
		// It is analysed as one function, so that a name is told from another one like it.
		this.references = analyseCaptures(root, new Map()).references;
	}

	/** The name an identifier refers to. */
	refersTo(n: B.Node): B.Identifier | null {
		return n.type === 'Identifier' ? (this.references.get(n)?.id ?? null) : null;
	}

	/** `retry({ times: 2 })` with `function retry({ times = 1 })`. */
	unpacked(p: B.ObjectPattern, given: B.Node): boolean {
		const o = bareOf(given);
		if (o.type !== 'ObjectExpression') return false;
		for (const part of p.properties) {
			if (part.type !== 'ObjectProperty' || part.computed || part.key.type !== 'Identifier')
				return false;
			const { name } = part.key;
			const own = part.value.type === 'AssignmentPattern' ? part.value.left : part.value;
			if (own.type !== 'Identifier') return false;
			const value = o.properties.find(
				(x): x is B.ObjectProperty =>
					x.type === 'ObjectProperty' && x.key.type === 'Identifier' && x.key.name === name,
			)?.value;
			const missing = part.value.type === 'AssignmentPattern' ? part.value.right : id('undefined');
			this.variable(own, copyOf(value ?? missing) as B.Expression, null);
		}
		return true;
	}

	/** Gives a name of the decorator what it stands for: a constant, or a static of the class. */
	variable(own: B.Identifier, value: B.Expression | null, t: B.TSType | null): void {
		const known = value && constantOf(value);
		const object = value && bareOf(value);
		if (object?.type === 'ObjectExpression' && this.asParts(own, object)) return;
		if (known && !this.changes(own)) {
			this.values.set(own, known);
			return;
		}
		const name = this.project.names.fresh(own.name);
		this.values.set(own, member(id(this.cls), name));
		this.field(name, value, t);
	}

	field(name: string, value: B.Expression | null, t: B.TSType | null): void {
		this.shared.push({
			type: 'ClassProperty',
			key: id(name),
			static: true,
			value,
			computed: false,
			...(t && { typeAnnotation: typed(copyOf(t)) }),
		} as unknown as B.ClassProperty);
	}

	changes(own: B.Identifier): boolean {
		for (const [use, b] of this.references) if (b.id === own && this.stores.has(use)) return true;
		return false;
	}

	/** The names something is stored into. */
	stores: ReadonlySet<B.Node> = new Set();

	/** An options object that is only read by its names: each property is a value of its own. */
	asParts(own: B.Identifier, o: B.ObjectExpression): boolean {
		const parts = new Map<string, B.Expression>();
		for (const p of o.properties) {
			if (p.type !== 'ObjectProperty' || p.computed || p.key.type !== 'Identifier') return false;
			parts.set(p.key.name, p.value as B.Expression);
		}
		let isRead = true;
		rewrite(this.root, (n, parent, key) => {
			if (this.refersTo(n) !== own) return;
			const byName =
				(parent?.type === 'MemberExpression' && key === 'object' && !parent.computed) ||
				(parent?.type === 'VariableDeclarator' && parent.id.type === 'ObjectPattern');
			if (!byName) isRead = false;
		});
		if (!isRead || this.changes(own)) return false;
		for (const [key, value] of parts) {
			const known = constantOf(value);
			if (known) {
				parts.set(key, known);
				continue;
			}
			const name = this.project.names.fresh(key);
			this.field(name, value, null);
			parts.set(key, member(id(this.cls), name));
		}
		this.objects.set(own, parts);
		return true;
	}
}

/** The names a function stores into. */
export function storesIn(root: B.Node): Set<B.Node> {
	const out = new Set<B.Node>();
	rewrite({ type: 'File', root } as unknown as B.Node, (n) => {
		if (n.type === 'AssignmentExpression') for (const i of patternIds(n.left)) out.add(i);
		if (n.type === 'UpdateExpression') out.add(n.argument);
	});
	return out;
}
