// `new Uint8Array(20)`, `Int32Array.from(xs)`: VBA gets a plain list of numbers, and what is stored in
// it is made to fit as TypeScript does (`TsSupport.TypedValue("Uint8", 300)` is 44). A number that
// fits for certain is stored as it is. Typed arrays that share one memory (`buffer`, a `subarray` that
// is stored into) have no VBA form.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { HandFile, Project } from './files';
import { isPath } from './filled-places';
import { nameOf } from './name-index';
import {
	block,
	call,
	copyOf,
	id,
	isFunction,
	member,
	rewrite,
	run,
	store,
	type Made,
} from './rewrite';
import { arrow, keyword, listOf, support } from './support-call';
import { bitsOf, TypedKinds } from './typed-kinds';

const NUMBERS = listOf(keyword('Number'));
const STORES = /^(?:fill|set|sort|reverse|copyWithin)$/;

const number = (value: number): B.NumericLiteral =>
	({ type: 'NumericLiteral', value }) as B.NumericLiteral;
const text = (value: string): B.StringLiteral =>
	({ type: 'StringLiteral', value }) as B.StringLiteral;
const binary = (operator: '+' | '-' | '*', left: B.Node, right: B.Node): B.BinaryExpression =>
	({ type: 'BinaryExpression', operator, left, right }) as B.BinaryExpression;

const made = (kind: string, from: B.Node): B.Node =>
	support('TypedNew', [text(kind), from], NUMBERS);

export function typedArrays(project: Project): void {
	const kinds = new TypedKinds(project);
	for (const file of project.files) new TypedFile(project, file, kinds).plan();
	for (const change of kinds.changes) change();
}

type Change = (parent: B.Node | null, key: string) => B.Node | void;

class TypedFile {
	/** What becomes of each node, found before any of them changes. */
	private readonly todo = new Map<B.Node, Change>();

	constructor(
		private readonly project: Project,
		private readonly file: HandFile,
		private readonly kinds: TypedKinds,
	) {}

	plan(): void {
		const { program } = this.file;
		rewrite(program, (n, parent) => this.look(n, parent));
		if (!this.todo.size) return;
		this.kinds.changes.push(() =>
			rewrite(program, (n, parent, key) => this.todo.get(n)?.(parent, key)),
		);
	}

	private look(n: B.Node, parent: B.Node | null): void {
		if (n.type === 'NewExpression') this.creation(n);
		else if (n.type === 'CallExpression') this.method(n, parent);
		else if (n.type === 'AssignmentExpression') this.assignment(n);
		else if (n.type === 'UpdateExpression') this.update(n);
		else if (n.type === 'MemberExpression' && !n.computed) this.property(n);
	}

	private refuse(n: B.Node, message: string): void {
		this.project.refuse(this.file, n, message);
	}

	private creation(n: B.NewExpression): void {
		const kind = this.kinds.named(n.callee);
		if (kind === null) return;
		const [from] = n.arguments;
		if (n.arguments.length > 1 || (from && this.isBuffer(from))) {
			this.refuse(
				n,
				'A typed array over an ArrayBuffer has no VBA form, as VBA arrays share no memory: make it from a length or a list of numbers',
			);
			return;
		}
		this.project.note(
			this.file,
			n,
			`${kind}Array is a plain array of numbers: what is stored in it is made to fit`,
		);
		this.todo.set(n, () => this.listOf(kind, from ?? number(0)));
	}

	private isBuffer(e: B.Node): boolean {
		const at = plain(e);
		if (at.type === 'NewExpression')
			return at.callee.type === 'Identifier' && /^(?:Shared)?ArrayBuffer$/.test(at.callee.name);
		if (at.type === 'MemberExpression') return nameOf(at.property, at.computed) === 'buffer';
		const b = at.type === 'Identifier' ? this.kinds.binding(at) : null;
		const init = b?.node.type === 'VariableDeclarator' ? b.node.init : null;
		return !!init && plain(init).type === 'NewExpression' && this.isBuffer(init);
	}

	/** The list a typed array is made from: one of fitting numbers is the list itself. */
	private listOf(kind: string, from: B.Node): B.Node {
		const at = plain(from);
		const fits = (x: B.Node | null): boolean =>
			!!x && x.type !== 'SpreadElement' && this.kinds.fits(x, kind);
		return at.type === 'ArrayExpression' && at.elements.every(fits) ? at : made(kind, from);
	}

	private method(n: B.CallExpression, parent: B.Node | null): void {
		const c = plain(n.callee);
		if (c.type !== 'MemberExpression' || c.computed || c.object.type === 'Super') return;
		const name = nameOf(c.property) ?? '';
		const args = n.arguments;
		const of = this.kinds.named(c.object);
		if (of !== null) {
			if (name === 'of')
				this.todo.set(n, () =>
					this.listOf(of, { type: 'ArrayExpression', elements: args } as B.ArrayExpression),
				);
			else if (name === 'from')
				this.todo.set(n, () =>
					args.length > 1 ? made(of, call(member(id('Array'), 'from'), args)) : made(of, args[0]!),
				);
			return;
		}
		const kind = this.kinds.kindOf(c.object);
		if (kind === null) return;
		const object = c.object as B.Expression;
		if ((name === 'sort' || name === 'toSorted') && !args.length)
			this.todo.set(n, () => {
				n.arguments = [arrow([id('a'), id('b')], binary('-', id('a'), id('b'))) as B.Expression];
			});
		else if (name === 'fill' && args[0] && !this.kinds.fits(args[0], kind))
			this.todo.set(n, () => {
				n.arguments = [this.fitted(kind, args[0]!) as B.Expression, ...args.slice(1)];
			});
		else if (name === 'with' && args[1] && !this.kinds.fits(args[1], kind))
			this.todo.set(n, () => {
				n.arguments = [args[0]!, this.fitted(kind, args[1]!) as B.Expression];
			});
		else if (name === 'map' && !this.isFitting(args[0], kind))
			this.todo.set(n, () => made(kind, { ...n }));
		else if (name === 'set') this.set(n, object, kind, parent);
		else if (name === 'subarray') this.part(n, c, parent);
	}

	/** Whether a function only gives numbers that fit. */
	private isFitting(f: B.Node | undefined, kind: string): boolean {
		return (
			kind === 'Float64' ||
			(!!f && isFunction(f) && this.kinds.results(f).every((r) => this.kinds.fits(r, kind)))
		);
	}

	/** `a.set(list, at)`: each number is stored. */
	private set(n: B.CallExpression, a: B.Expression, kind: string, parent: B.Node | null): void {
		const [from, at] = n.arguments;
		const isPlain = (e: B.Node): boolean =>
			isPath(e) || (e.type === 'BinaryExpression' && isPlain(e.left) && isPlain(e.right));
		if (!from || parent?.type !== 'ExpressionStatement' || !isPath(a) || (at && !isPlain(at))) {
			this.refuse(n, 'This set() of a typed array has no VBA form: store the numbers in a loop');
			return;
		}
		const [item, index] = [this.project.names.fresh('item'), this.project.names.fresh('index')];
		this.todo.set(n, () => {
			const place = {
				...member(copyOf(a), ''),
				property: at ? binary('+', id(index), copyOf(at)) : id(index),
				computed: true,
			} as B.MemberExpression;
			const body = block([run(store(place, this.fitted(kind, id(item)) as B.Expression))]);
			return call(member(from as B.Expression, 'forEach'), [
				arrow([id(item), id(index)], body) as B.Expression,
			]);
		});
	}

	/** `a.subarray(1, 3)` is a copy of that part, where nothing is stored into it. */
	private part(n: B.CallExpression, c: B.MemberExpression, parent: B.Node | null): void {
		const only = (p: B.Node | null): boolean => {
			if (p?.type === 'SpreadElement' || p?.type === 'ForOfStatement') return true;
			if (p?.type === 'NewExpression') return this.kinds.named(p.callee) !== null;
			if (p?.type !== 'MemberExpression') return false;
			return p.computed || !STORES.test(nameOf(p.property) ?? '');
		};
		const isArgument =
			parent?.type === 'CallExpression' &&
			parent.callee.type === 'MemberExpression' &&
			nameOf(parent.callee.property) === 'set';
		if (!only(parent) && !isArgument)
			this.refuse(
				n,
				'subarray() shares the memory of its array, which VBA has no form for: use slice() for a copy, or keep the array and an offset',
			);
		this.todo.set(n, () => void (c.property = id('slice')));
	}

	private placeOf(e: B.Node): { place: B.MemberExpression; kind: string } | null {
		const place = plain(e);
		if (place.type !== 'MemberExpression' || !place.computed) return null;
		const kind = this.kinds.kindOf(place.object);
		return kind === null || kind === 'Float64' ? null : { place, kind };
	}

	private assignment(n: B.AssignmentExpression): void {
		const at = this.placeOf(n.left);
		if (!at) return;
		const { place, kind } = at;
		if (n.operator === '=') {
			if (!this.kinds.fits(n.right, kind))
				this.todo.set(n, () => void (n.right = this.fitted(kind, n.right) as B.Expression));
			return;
		}
		if (/^(?:&&|\|\||\?\?)=$/.test(n.operator)) return;
		const value = {
			type: 'BinaryExpression',
			operator: n.operator.slice(0, -1),
			left: copyOf(place),
			right: n.right,
		} as B.BinaryExpression;
		if (this.kinds.fits(value, kind)) return;
		if (!this.isTwice(place)) return;
		this.todo.set(n, () => store(place, this.fitted(kind, value) as B.Expression));
	}

	private update(n: B.UpdateExpression): void {
		const at = this.placeOf(n.argument);
		if (!at || !this.isTwice(at.place)) return;
		this.todo.set(n, (parent, key) => {
			if (parent?.type !== 'ExpressionStatement' && key !== 'update') {
				if (bitsOf(at.kind) < 32)
					this.project.note(
						this.file,
						n,
						`A step inside an expression does not go round at the end of a ${at.kind}Array: step it in a statement of its own if it can get there`,
					);
				return;
			}
			const next = binary(n.operator === '++' ? '+' : '-', copyOf(at.place), number(1));
			return store(at.place, this.fitted(at.kind, next) as B.Expression);
		});
	}

	/** Whether a place can be read and then stored into: `a[i]`, `a[y * w + x]`. */
	private isTwice({ object, property }: B.MemberExpression): boolean {
		const isIndex = (e: B.Node): boolean => {
			const at = plain(e);
			return at.type === 'BinaryExpression' ? isIndex(at.left) && isIndex(at.right) : isPath(at);
		};
		return isPath(object) && isIndex(property);
	}

	private property(n: B.MemberExpression): void {
		const name = nameOf(n.property);
		if (name === 'BYTES_PER_ELEMENT') {
			const kind = this.kinds.named(n.object) ?? this.kinds.kindOf(n.object);
			if (kind !== null) this.todo.set(n, () => number(bitsOf(kind) / 8));
		} else if (name === 'byteLength' || name === 'buffer' || name === 'byteOffset') {
			const kind = this.kinds.kindOf(n.object);
			if (kind === null) return;
			if (name === 'byteLength')
				this.todo.set(n, () =>
					binary('*', member(n.object as B.Expression, 'length'), number(bitsOf(kind) / 8)),
				);
			else
				this.refuse(n, `${name} of a typed array has no VBA form, as VBA arrays share no memory`);
		}
	}

	private fitted(kind: string, value: B.Node): B.Node {
		return {
			...support('TypedValue', [text(kind), value], keyword('Number')),
			from: value.loc,
		} as Made & B.Node;
	}
}
