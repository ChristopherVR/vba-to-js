// The cells of the variables and fields of the hand-written files, and what is stored in them.
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import type { Project } from '../files';
import { NameIndex, nameOf } from '../name-index';
import type { Binding } from '../steps/bindings';
import { Cell } from './cell';
import { privateFields } from './private-fields';

/** The name of a field, a private one too, or null for a computed one. */
export const fieldName = (key: B.Node, computed?: boolean | null): string | null =>
	key.type === 'PrivateName' ? `#${key.id.name}` : nameOf(key, !!computed);

export abstract class Patterns extends NameIndex {
	private readonly bindings = new Map<Binding, Cell>();
	protected readonly fields = new Map<string, Cell>();
	protected readonly privates: ReadonlyMap<B.Node, string>;
	/** The calls and stores that change an array, and the array. */
	readonly changes = new Map<B.Node, { readonly array: B.Node; readonly cell: Cell }>();

	constructor(project: Project) {
		super(project);
		this.privates = privateFields(project);
	}

	/** The cell of what an expression gives. */
	abstract of(node: B.Node): Cell;

	/** The cell of a field; `at` is what names it there. */
	field(named: string, at?: B.Node): Cell {
		const name = (at && this.privates.get(at)) ?? named;
		const known = this.fields.get(name) ?? new Cell();
		this.fields.set(name, known);
		known.root.holders.add(name);
		return known.root;
	}

	/** The cell of a variable by the identifier that declares or uses it. */
	variable(e: B.Node): Cell | null {
		const b = this.binding(e);
		if (!b) return null;
		const known = this.bindings.get(b) ?? new Cell();
		this.bindings.set(b, known);
		known.root.holders.add(b);
		return known.root;
	}

	/** What a pattern (a variable, a field, `{ rows }`) is given. */
	protected pattern(p: B.Node, given: Cell): void {
		switch (p.type) {
			case 'Identifier':
				this.variable(p)?.join(given);
				return;
			case 'TSParameterProperty': {
				this.pattern(p.parameter, given);
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				const name = fieldName(own);
				if (name) this.field(name, own).join(given);
				return;
			}
			case 'AssignmentPattern':
				given.join(this.of(p.right));
				this.pattern(p.left, given);
				return;
			case 'ArrayPattern':
				for (const e of p.elements)
					if (e?.type === 'RestElement') {
						const rest = new Cell().keep();
						rest.item.join(given.item);
						this.pattern(e.argument, rest);
					} else if (e) this.pattern(e, given.item);
				return;
			case 'ObjectPattern':
				for (const x of p.properties)
					if (x.type === 'RestElement') this.pattern(x.argument, given);
					else {
						const name = fieldName(x.key, x.computed);
						const cell = name === null ? given.item : this.field(name, x.key);
						this.pattern(x.value, cell);
					}
				return;
			case 'MemberExpression':
				this.stored(p, p);
				this.of(p).join(given);
				return;
			default:
				if (plain(p) !== p) this.pattern(plain(p), given);
		}
	}

	/** Notes a store into an item, or the length, of an array. */
	protected stored(target: B.Node, by: B.Node): void {
		const t = plain(target);
		if (t.type !== 'MemberExpression') return;
		if (!t.computed && fieldName(t.property) !== 'length') return;
		this.changes.set(by, { array: t.object, cell: this.of(t.object) });
		this.of(t.object).change();
	}
}
