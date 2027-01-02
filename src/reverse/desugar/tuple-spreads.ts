// `move(...point)`: TypeScript allows a spread into parameters only where the length is known, so
// it is `move(point[0], point[1])`. The length is that of the tuple type, or what the parameters of
// the function leave. What is not just read twice is given to a function of its own first.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { NameIndex, nameOf } from './name-index';
import { membersOf } from './receivers';
import { copyOf, find, id, isFunction, keyName, rewrite } from './rewrite';

type Call = B.CallExpression | B.NewExpression;

const WALKS = /^(?:map|flatMap|forEach|filter|some|every|find|findIndex|findLast)$/;
/** Methods of the library with arguments of their own, each of which needs its place. */
const PLACED =
	/^(?:set|add|has|get|delete|slice|substring|padStart|padEnd|includes|indexOf|replace|replaceAll|UTC)$/;
/** How many arguments those take at most that say nothing else about an array of any length. */
const MOST: ReadonlyMap<string, number> = new Map([
	...['slice', 'substring', 'padStart', 'padEnd', 'pow', 'atan2'].map((m) => [m, 2] as const),
]);
const LISTS = /^(?:Readonly)?Array$/;

/** Whether an expression can be written several times: `a.b[0]`. */
function isSimple(n: B.Node): boolean {
	const e = plain(n);
	if (/^(?:Identifier|ThisExpression|StringLiteral|NumericLiteral)$/.test(e.type)) return true;
	if (e.type !== 'MemberExpression') return false;
	return isSimple(e.object) && (!e.computed || isSimple(e.property));
}

const isOptional = (x: B.Node): boolean =>
	x.type === 'TSOptionalType' || (x.type === 'TSNamedTupleMember' && !!x.optional);

const mayLack = (p: B.Node | undefined): boolean =>
	p?.type === 'AssignmentPattern' || (p?.type === 'Identifier' && !!p.optional);

const annotated = (n: B.Node): B.TSType | null => {
	const { typeAnnotation: a } = n as { typeAnnotation?: B.Node | null };
	return a?.type === 'TSTypeAnnotation' ? a.typeAnnotation : null;
};

class TupleSpreads extends NameIndex {
	/** The call of an array method that each callback is given to. */
	private readonly walks = new Map<B.Node, B.CallExpression>();

	/** The class above, for each `super(...)`. */
	private readonly supers = new Map<B.Node, B.Node>();

	constructor(private readonly project: Project) {
		super(project);
		for (const { node } of project.classes())
			for (const n of find(node, (x): x is B.CallExpression => x.type === 'CallExpression'))
				if (n.callee.type === 'Super' && node.superClass) this.supers.set(n, node.superClass);
		for (const [c, e] of this.calls) {
			const [f] = e.arguments;
			if (f && isFunction(f) && c.type === 'MemberExpression' && !c.computed)
				if (c.property.type === 'Identifier' && WALKS.test(c.property.name)) this.walks.set(f, e);
		}
	}

	apply(): void {
		for (const { program } of this.project.files) {
			const calls = find(
				program,
				(n): n is Call => n.type === 'CallExpression' || n.type === 'NewExpression',
			);
			const made = new Map<B.Node, B.Node>();
			for (const c of calls) {
				const next = this.spelled(c);
				if (next) made.set(c, next);
			}
			if (made.size)
				rewrite(program, (n) => {
					const next = made.get(n);
					made.delete(n);
					return next;
				});
		}
	}

	private spelled(e: Call): B.Node | null {
		const at = e.arguments.findIndex((a) => a.type === 'SpreadElement');
		if (at < 0 || e.arguments.filter((a) => a.type === 'SpreadElement').length > 1) return null;
		const given = (e.arguments[at] as B.SpreadElement).argument;
		const from = plain(given) as B.Expression;
		if (from.type === 'ArrayExpression') {
			const { elements } = from;
			if (this.isPlaced(e) && elements.every((x) => x && x.type !== 'SpreadElement'))
				e.arguments.splice(at, 1, ...(elements as B.Expression[]));
			return null;
		}
		const type = this.typeOf(given);
		const count = this.taken(e, at, type);
		if (count === null) return null;
		const item = (x: B.Expression, i: number): B.Expression =>
			type?.type === 'TSTupleType' && type.elementTypes[i] && isOptional(type.elementTypes[i])
				? ({
						type: 'LogicalExpression',
						operator: '??',
						left: x,
						right: id('undefined'),
					} as B.LogicalExpression)
				: x;
		const items = (list: B.Expression): B.Expression[] =>
			Array.from({ length: count }, (_, i) =>
				item(
					{
						type: 'MemberExpression',
						object: copyOf(list),
						property: { type: 'NumericLiteral', value: i },
						computed: true,
						loc: from.loc,
					} as B.MemberExpression,
					i,
				),
			);
		if (isSimple(from)) {
			e.arguments.splice(at, 1, ...items(from));
			return null;
		}
		const others = e.arguments.filter((_, i) => i !== at);
		if (!others.every(isSimple) || find(e, (n) => n.type === 'AwaitExpression').length) return null;
		const list = id(this.project.names.fresh('given'));
		const args = e.arguments.flatMap((a, i) => (i === at ? items(list) : a));
		const param = {
			...list,
			...(type && { typeAnnotation: { type: 'TSTypeAnnotation', typeAnnotation: copyOf(type) } }),
		};
		return {
			type: 'CallExpression',
			callee: {
				type: 'ArrowFunctionExpression',
				params: [param],
				body: { ...e, arguments: args },
				async: false,
				expression: true,
			},
			arguments: [from],
			loc: e.loc,
		} as unknown as B.CallExpression;
	}

	/** How many arguments a spread is; null where the call takes it as it is, or nothing says it. */
	private taken(e: Call, at: number, type: B.TSType | null): number | null {
		const made = e.type === 'NewExpression' ? e.callee : this.supers.get(e);
		const f = made ? this.constructorOf(made) : this.target(e as B.CallExpression);
		if (!f && !this.isPlaced(e)) return null;
		if (!f && !type && at === e.arguments.length - 1) return this.most(e, at);
		if (f?.params.slice(0, at + 1).some((p) => p.type === 'RestElement')) return null;
		if (type?.type === 'TSTupleType') return this.lengthOf(type, f?.params.slice(at));
		if (type || !f || at < e.arguments.length - 1) return null;
		// (An item that is not there is undefined, which a parameter with a default takes.)
		const isOpen = this.project.files.some((file) => file.untyped);
		const isTaken = (p: B.Node): boolean =>
			p.type === 'Identifier'
				? isOpen || !p.optional
				: isOpen && p.type === 'AssignmentPattern' && p.left.type === 'Identifier';
		return f.params.every(isTaken) ? f.params.length - at : null;
	}

	/** The arguments a library method has left: `rows.slice(...range)`. */
	private most(e: Call, at: number): number | null {
		const c = plain(e.callee);
		const name = c.type === 'MemberExpression' ? nameOf(c.property, c.computed) : null;
		const most = name === null || this.hasMethod(name) ? undefined : MOST.get(name);
		return most === undefined ? null : most - at;
	}

	private own: ReadonlySet<string> | null = null;

	/** Whether a class of the program has a method of that name. */
	private hasMethod(name: string): boolean {
		this.own ??= new Set(
			this.project.classes().flatMap(({ node }) => membersOf(node).map((m) => keyName(m) ?? '')),
		);
		return this.own.has(name);
	}

	/** A function in a variable, a method of a Map or a text, or `new Date`. */
	private isPlaced(e: Call): boolean {
		const c = plain(e.callee);
		if (c.type === 'Identifier')
			return e.type === 'CallExpression'
				? !!this.binding(c)
				: c.name === 'Date' && !this.binding(c);
		const isMethod = c.type === 'MemberExpression' || c.type === 'OptionalMemberExpression';
		if (isMethod && c.object.type === 'Identifier' && c.object.name === 'Math')
			return (
				/^(?:pow|atan2|imul)$/.test(nameOf(c.property, c.computed) ?? '') && !this.binding(c.object)
			);
		return isMethod && PLACED.test(nameOf(c.property, c.computed) ?? '');
	}

	/** (An item that may be left out is undefined then, which a parameter with a default takes.) */
	private lengthOf(t: B.TSTupleType, params: readonly B.Node[] = []): number | null {
		const isOpen = t.elementTypes.some((x, i) => {
			if (isOptional(x)) return !mayLack(params[i]);
			return x.type === 'TSRestType';
		});
		return isOpen ? null : t.elementTypes.length;
	}

	/** The constructor that `new` of a class runs: its own, or the one of a class above it. */
	private constructorOf(of: B.Node, depth = 0): B.Function | null {
		const b = of.type === 'Identifier' ? this.binding(of) : null;
		if (b?.node.type !== 'ClassDeclaration' || depth > 50) return null;
		const { body, superClass } = b.node;
		const own = body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
		return own ?? (superClass ? this.constructorOf(superClass, depth + 1) : null);
	}

	/** The type a program writes for a value: a tuple, or the array it is in. */
	private typeOf(node: B.Node, depth = 0): B.TSType | null {
		if (depth > 5) return null;
		if (node.type === 'TSAsExpression') {
			const t = this.named(node.typeAnnotation);
			const isConst =
				t.type === 'TSTypeReference' &&
				t.typeName.type === 'Identifier' &&
				t.typeName.name === 'const';
			const list = plain(node.expression);
			if (!isConst) return t;
			return list.type === 'ArrayExpression' ? tuple(list.elements.length) : null;
		}
		const e = plain(node);
		if (e !== node) {
			const inner = (node as B.TSNonNullExpression).expression;
			return this.typeOf(inner, depth);
		}
		if (e.type === 'Identifier') {
			const b = this.binding(e);
			if (!b) return null;
			const own = b.node.type === 'VariableDeclarator' ? b.node.id : b.node;
			// (`put(...pair: [string, number])`)
			const said = /^(?:Identifier|RestElement)$/.test(own.type) ? annotated(own) : null;
			if (said) return this.named(said);
			if (b.kind === 'parameter' && b.fn) return this.walked(b.fn as B.Function, b.node, depth);
			if (b.node.type !== 'VariableDeclarator' || own.type !== 'Identifier') return null;
			const over = this.loops.get(b.node);
			if (over) return this.itemOf(this.typeOf(over, depth + 1));
			return b.node.init ? this.typeOf(b.node.init, depth + 1) : null;
		}
		if (e.type === 'MemberExpression' && e.computed)
			return this.itemOf(this.typeOf(e.object, depth + 1));
		if (e.type !== 'CallExpression') return null;
		const f = this.target(e);
		const result = f && isFunction(f) ? f.returnType : null;
		return result?.type === 'TSTypeAnnotation' ? this.named(result.typeAnnotation) : null;
	}

	/** What `list.map((p) => ...)` gives `p`. */
	private walked(f: B.Function, p: B.Node, depth: number): B.TSType | null {
		const call = this.walks.get(f);
		if (!call || f.params[0] !== p) return null;
		return this.itemOf(this.typeOf((call.callee as B.MemberExpression).object, depth + 1));
	}

	private named(t: B.TSType): B.TSType {
		if (t.type === 'TSTypeOperator' || t.type === 'TSParenthesizedType')
			return this.named(t.typeAnnotation);
		if (t.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return t;
		return (!t.typeParameters && this.project.aliasNamed(t.typeName.name)) || t;
	}

	private itemOf(t: B.TSType | null): B.TSType | null {
		if (t?.type === 'TSArrayType') return this.named(t.elementType);
		if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
		const [item] = t.typeParameters?.params ?? [];
		return LISTS.test(t.typeName.name) && item ? this.named(item) : null;
	}
}

const tuple = (length: number): B.TSTupleType =>
	({
		type: 'TSTupleType',
		elementTypes: Array.from({ length }, () => ({ type: 'TSAnyKeyword' })),
	}) as B.TSTupleType;

/** Writes the spreads of tuples into parameters as the items they are. */
export function tupleSpreads(project: Project): void {
	new TupleSpreads(project).apply();
}
