// Items past the end of an array. TypeScript reads one as undefined and makes the array longer when
// one is stored; VBA raises error 9 for both. This pass marks where a program counts on that: a read
// whose value is tested (`xs[i] ?? 0`, `tokens[at] === '('`), and a store into an array that starts
// empty (`xs[n] = true`). Everything else stays an index, which is plainer and tells a mistake.
import type * as B from '@babel/types';
import { plain } from './array-changes';
import { find, isFunction, isNode, keyName, type Made } from './desugar/rewrite';
import type { Binding } from './desugar/steps/bindings';
import { Emptied } from './emptied';
import { MovingEnds } from './moving-ends';
import { Parents } from './parents';
import type { ProgramInfo } from './program-info';
import { Signs } from './signs';
import { StaticTypes } from './static-types';
import { isString } from './vba-types';

type Item = B.MemberExpression | B.OptionalMemberExpression;

const EQUAL = /^[!=]==?$/;

/** An expression as a text that is the same for the same expression. */
export const textOf = (e: B.Node): string =>
	JSON.stringify(plain(e), (k, v: unknown) =>
		/^(?:loc|from|start|end|extra|\w+Comments|loose|open|asked|before|grows|read)$/.test(k)
			? undefined
			: isNode(v)
				? plain(v)
				: v,
	);

/** Whether a type says that a value may be undefined. */
export const allowsNothing = (n: B.Node | null | undefined): boolean => {
	const t = n?.type === 'TSTypeAnnotation' ? n.typeAnnotation : n;
	if (t?.type === 'TSParenthesizedType') return allowsNothing(t.typeAnnotation);
	return t?.type === 'TSUnionType' && t.types.some((x) => x.type === 'TSUndefinedKeyword');
};

/** `''`, which is what VBA reads past the end of a text. */
export const isNoText = (e: B.Node): boolean => e.type === 'StringLiteral' && e.value === '';

const isPrinted = ({ callee: c }: B.CallExpression): boolean =>
	c.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === 'console';

/** `Boolean(x)`. */
const isBooleanCall = ({ callee: c }: B.CallExpression): boolean =>
	c.type === 'Identifier' && c.name === 'Boolean';

/** A value to take instead of one that is not there: `''`, `0`, `[]`, `{}`. */
const isValue = (e: B.Node): boolean =>
	/^(?:StringLiteral|NumericLiteral|ArrayExpression|ObjectExpression|TemplateLiteral)$/.test(
		plain(e).type,
	);

const isLength = (e: B.Node, of?: string): boolean =>
	e.type === 'MemberExpression' &&
	!e.computed &&
	e.property.type === 'Identifier' &&
	e.property.name === 'length' &&
	(of === undefined || textOf(e.object) === of);

export class LooseItems {
	private readonly types: StaticTypes;
	private readonly emptied: Emptied;
	private readonly parents: Parents;
	private readonly signs: Signs;
	private readonly asked = new Map<B.Node, boolean>();
	/** Variables that are being looked at: `n = given ? n : this.root` asks about itself. */
	private readonly testing = new Set<B.Node>();
	private called: ReadonlyMap<string, readonly B.Node[]> | null = null;

	constructor(
		private readonly program: ProgramInfo,
		private readonly programs: readonly B.Program[],
		/** Those in plain JavaScript, where nobody was told that an item may be missing. */
		private readonly untyped: ReadonlySet<B.Program> = new Set(),
	) {
		this.types = new StaticTypes(program, programs);
		this.emptied = new Emptied(this.types, programs);
		this.parents = new Parents(programs);
		this.signs = new Signs(this.types, this.parents);
	}

	run(): void {
		for (const program of this.programs) {
			const all = find(
				program,
				(n): n is Item => /^(?:Optional)?MemberExpression$/.test(n.type) && (n as Item).computed,
			);
			for (const n of all) if (!this.isTarget(n)) (n as Made).read = true;
			for (const n of all) if (this.isCharacter(n) && this.isAskedFor(n)) (n as Made).loose = true;
			for (const n of all)
				if (!this.isTarget(n) && this.signs.mayBeNegative(n.property)) (n as Made).before = true;
			const items = all.filter((n) => this.isItem(n));
			const stores = new Set<Item>();
			for (const n of items) if (this.isStored(n)) stores.add(n);
			const isOpen = this.untyped.has(program);
			// (What turns out to be a text only as the code is written.)
			for (const n of all)
				if (!this.types.of(n.object) && n.property.type !== 'StringLiteral' && !this.isTarget(n))
					if (this.isAskedFor(n)) (n as Made).asked = true;
			for (const n of items) {
				const isLooked = this.isAsked(n) || (isOpen && !this.isTarget(n) && !this.isChanged(n));
				if (!stores.has(n) && isLooked && !this.isWithin(n, this.hasFallback(n)))
					(n as Made).loose = true;
			}
			for (const n of stores) if (this.grows(n, items)) (n as Made).grows = true;
			if (!isOpen) continue;
			for (const n of all)
				if (!this.types.of(n.object) && !this.isTarget(n) && !this.isChanged(n))
					if (n.property.type !== 'StringLiteral' && !this.isWithin(n, this.hasFallback(n)))
						Object.assign(n as Made, { loose: true, open: true });
			for (const n of all) {
				if (this.types.of(n.object) || !this.isStored(n) || n.property.type === 'StringLiteral')
					continue;
				if (!this.isWithin(n, true) && !this.isRead(n, all)) (n as Made).grows = true;
			}
		}
		new MovingEnds(this.types, this.parents, this.programs).run();
	}

	/** `xs[i]` of an array whose length its type does not tell. */
	private isItem(n: Item): boolean {
		const t = this.types.of(n.object);
		if (!t?.list) return false;
		const { property: p } = n;
		if (p.type === 'NumericLiteral' && t.shape?.field(String(p.value))) return false;
		return p.type !== 'StringLiteral';
	}

	/** Whether a method is called on the item, which may change it where it is held. */
	private isChanged(n: Item): boolean {
		const { at, around: p } = this.outside(n);
		return p?.type === 'MemberExpression' && p.object === at;
	}

	/** `text[i]`. */
	private isCharacter(n: Item): boolean {
		const t = this.types.of(n.object);
		return isString(t) && !t?.list && !t?.array && !this.isTarget(n);
	}

	/**
	 * Whether the program tells a character that is not there from a text: `c === undefined`,
	 * `s[i] ?? ''`. Any other test (`s[i] === '('`, `!s[i]`) gives the same for the empty text that
	 * VBA reads there.
	 */
	private isAskedFor(n: B.Node): boolean {
		const { at, around: p } = this.outside(n);
		if (p?.type === 'LogicalExpression' && p.left === at)
			return p.operator === '??' && !isNoText(p.right);
		if (p?.type === 'BinaryExpression') return this.isLookedAt(n);
		if (p?.type === 'UnaryExpression') return p.operator === 'typeof';
		if (p && 'test' in p && p.test === at) return false;
		// (`console.log(s[i])` tells them apart too.)
		if (p?.type === 'CallExpression' && isPrinted(p)) {
			const { property: i } = plain(n) as Item;
			return i.type !== 'NumericLiteral' && !this.isWithin(plain(n) as Item, false);
		}
		return this.isAsked(n);
	}

	/** The node around an expression, and the expression as that has it. */
	private outside(n: B.Node): { at: B.Node; around: B.Node | undefined } {
		let at = n;
		let around = this.parents.of(at);
		while (around && plain(around) !== around) {
			at = around;
			around = this.parents.of(at);
		}
		return { at, around };
	}

	/** Whether something is stored into the item, or it is deleted. */
	private isTarget(n: Item): boolean {
		const { at, around: p } = this.outside(n);
		if (p?.type === 'AssignmentExpression' || p?.type === 'AssignmentPattern') return p.left === at;
		if (p?.type === 'ForOfStatement' || p?.type === 'ForInStatement') return p.left === at;
		if (p?.type === 'UnaryExpression') return p.operator === 'delete';
		// (`a[i][j] = x` stores into `a[i]` where that is held.)
		if (p?.type === 'MemberExpression' && p.object === at) return this.isTarget(p);
		if (p?.type === 'ObjectProperty')
			return this.parents.of(p)?.type === 'ObjectPattern' && p.value === at;
		return /^(?:UpdateExpression|ArrayPattern|RestElement)$/.test(p?.type ?? '');
	}

	private isStored(n: Item): boolean {
		const { at, around: p } = this.outside(n);
		return (
			p?.type === 'AssignmentExpression' && p.left === at && /^(?:\?\?|\|\|)?=$/.test(p.operator)
		);
	}

	/** Whether the program does something else when there is no such item. */
	private isAsked(n: B.Node): boolean {
		const { at, around: p } = this.outside(n);
		switch (p?.type) {
			case 'LogicalExpression':
				return p.left === at || (p.operator !== '??' && this.isAsked(p));
			case 'BinaryExpression':
				return EQUAL.test(p.operator);
			case 'UnaryExpression':
				return p.operator === '!' || p.operator === 'typeof';
			case 'IfStatement':
			case 'WhileStatement':
			case 'DoWhileStatement':
			case 'ForStatement':
			case 'ConditionalExpression':
				return p.test === at || (p.type === 'ConditionalExpression' && this.isAsked(p));
			case 'OptionalMemberExpression':
				return p.object === at && p.optional;
			case 'OptionalCallExpression':
				return p.callee === at && p.optional;
			case 'ArrayExpression':
				return this.isSifted(p);
			case 'VariableDeclarator':
				return p.init === at && this.isTested(p.id);
			case 'AssignmentExpression':
				if (p.right !== at || p.operator !== '=') return false;
				return this.isTested(p.left) || this.isAsked(p);
			case 'ReturnStatement':
				return this.givesNothing(p);
			case 'ArrowFunctionExpression':
				return p.body === at && this.canGiveNothing(p);
			case 'CallExpression':
				if (isBooleanCall(p)) return true;
				return this.takesNothing(p, p.arguments.indexOf(at as B.Expression));
			default:
				return false;
		}
	}

	/** Whether what goes over a list looks for missing items: `[a[i - 1], a[i]].find((x) => x && ...)`. */
	private isSifted(list: B.ArrayExpression): boolean {
		const { at, around: p } = this.outside(list);
		if (p?.type === 'VariableDeclarator' && p.init === at && p.id.type === 'Identifier')
			return !!this.types.binding(p.id)?.uses.some((u) => this.isWalked(u.id));
		return this.isWalked(at);
	}

	private isWalked(list: B.Node): boolean {
		const { at, around: m } = this.outside(list);
		if (m?.type !== 'MemberExpression' || m.object !== at || m.computed) return false;
		const call = this.parents.of(m);
		if (call?.type !== 'CallExpression' || call.callee !== m) return false;
		const [f] = call.arguments;
		if (f?.type === 'Identifier') return f.name === 'Boolean';
		if (!f || !isFunction(f) || !f.params[0]) return false;
		return f.params[0].type === 'Identifier' && this.isTested(f.params[0]);
	}

	/** Whether the program says what it takes for an item that is not there: `row[x] ?? 0`. */
	private hasFallback(n: Item): boolean {
		const { at, around: p } = this.outside(n);
		if (p?.type === 'LogicalExpression')
			return p.left === at && (p.operator === '??' || (p.operator === '||' && isValue(p.right)));
		if (p?.type !== 'BinaryExpression' || !EQUAL.test(p.operator)) return false;
		const other = plain(p.left === at ? p.right : p.left);
		return other.type === 'Identifier' && other.name === 'undefined';
	}

	private givesNothing(n: B.Node): boolean {
		const f = this.parents.functionOf(n);
		return !!f && this.canGiveNothing(f);
	}

	/** Whether a function says that it may give nothing, or does not say and its callers look. */
	private canGiveNothing(f: B.Function): boolean {
		if (f.returnType) return allowsNothing(f.returnType);
		const known = this.asked.get(f);
		if (known !== undefined) return known;
		this.asked.set(f, false);
		const around = this.parents.of(f);
		const member = f.type === 'ClassMethod' ? f : around?.type === 'ClassProperty' ? around : null;
		if (member) {
			const isLooked = (this.calls().get(keyName(member) ?? '') ?? []).some((c) => this.isAsked(c));
			this.asked.set(f, isLooked);
			return isLooked;
		}
		const id =
			f.type === 'FunctionDeclaration'
				? f.id
				: around?.type === 'VariableDeclarator' && around.init === f
					? around.id
					: null;
		const b = id && this.types.binding(id);
		const isAsked = !!b?.uses.some((u) => {
			const call = this.parents.of(u.id);
			return call?.type === 'CallExpression' && call.callee === u.id && this.isAsked(call);
		});
		this.asked.set(f, isAsked);
		return isAsked;
	}

	/** The calls of a member by its name: `this.peek()`. */
	private calls(): ReadonlyMap<string, readonly B.Node[]> {
		if (this.called) return this.called;
		const out = new Map<string, B.Node[]>();
		for (const program of this.programs)
			for (const n of find(program, (x): x is B.CallExpression => x.type === 'CallExpression')) {
				const at = plain(n.callee);
				const name =
					at.type === 'MemberExpression' && !at.computed
						? keyName({ key: at.property } as B.Node)
						: null;
				if (name) out.set(name, [...(out.get(name) ?? []), n]);
			}
		this.called = out;
		return out;
	}

	/** Whether the parameter that gets an argument may be left out. */
	private takesNothing(call: B.CallExpression, at: number): boolean {
		const b = at < 0 ? undefined : this.types.binding(call.callee);
		if (b?.kind !== 'function') return false;
		const p = (b.node as B.FunctionDeclaration).params[at];
		if (p?.type === 'AssignmentPattern') return true;
		return p?.type === 'Identifier' && (!!p.optional || allowsNothing(p.typeAnnotation));
	}

	/** Whether a variable may have nothing: its type says so, or the program looks. */
	private isTested(v: B.Node): boolean {
		if (v.type !== 'Identifier') return false;
		const b = this.types.binding(v);
		if (!b) return false;
		const own = b.node.type === 'VariableDeclarator' ? b.node.id : b.node;
		if (own.type === 'Identifier' && own.typeAnnotation) return allowsNothing(own.typeAnnotation);
		if (this.testing.has(b.node)) return false;
		this.testing.add(b.node);
		const isLooked = b.uses.some((u) => !u.write && this.isLookedAt(u.id));
		this.testing.delete(b.node);
		return isLooked;
	}

	private isLookedAt(use: B.Node): boolean {
		const { at, around: p } = this.outside(use);
		if (p?.type === 'BinaryExpression') {
			const other = plain(p.left === at ? p.right : p.left);
			return (
				EQUAL.test(p.operator) &&
				(other.type === 'NullLiteral' ||
					(other.type === 'Identifier' && other.name === 'undefined'))
			);
		}
		if (p?.type === 'ReturnStatement') return this.givesNothing(p);
		if (p?.type === 'CallExpression' && isBooleanCall(p)) return true;
		return /^(?:Declarator|Assignment|Call)/.test(p?.type ?? '') ? false : this.isAsked(use);
	}

	/**
	 * Whether the index is the counter of a loop that ends with the array. For a store (`strict`) the
	 * loop has to name the array; a read is also taken as inside when nothing says otherwise.
	 */
	private isWithin(n: Item, strict: boolean): boolean {
		const key = plain(n.property);
		const [counter, by] =
			key.type === 'BinaryExpression' &&
			/^[-+]$/.test(key.operator) &&
			key.right.type === 'NumericLiteral'
				? [plain(key.left), key.operator === '-' ? -key.right.value : key.right.value]
				: [key, 0];
		const b = counter.type === 'Identifier' ? this.types.binding(counter) : undefined;
		const { loop } = b ?? {};
		if (!b?.header || loop?.type !== 'ForStatement' || loop.test?.type !== 'BinaryExpression')
			return false;
		const { left, operator, right } = loop.test;
		if (plain(left) !== left || left.type !== 'Identifier' || left.name !== b.name) return false;
		if (/^>=?$/.test(operator)) return !strict && by <= 0;
		if (!/^<=?$/.test(operator)) return false;
		if (by < 0 && !(this.start(b) >= -by)) return false;
		return this.endsWith(right, textOf(n.object), by + (operator === '<=' ? 1 : 0), strict);
	}

	/** Whether an index counts up in a loop. */
	private isCounted(key: B.Node): boolean {
		const b = key.type === 'Identifier' ? this.types.binding(key) : undefined;
		if (!b?.header || b.loop?.type !== 'ForStatement') return false;
		const { test } = b.loop;
		return test?.type === 'BinaryExpression' && /^<=?$/.test(test.operator);
	}

	private start(b: Binding): number {
		const init = b.node.type === 'VariableDeclarator' ? b.node.init : null;
		return init?.type === 'NumericLiteral' ? init.value : -1;
	}

	private endsWith(end: B.Node, list: string, by: number, strict: boolean): boolean {
		const e = plain(end);
		if (isLength(e, list)) return by <= 0;
		if (e.type === 'BinaryExpression' && e.operator === '-' && e.right.type === 'NumericLiteral')
			return this.endsWith(e.left, list, by - e.right.value, strict);
		if (e.type === 'Identifier') {
			const b = this.types.binding(e);
			const init = b?.node.type === 'VariableDeclarator' ? b.node.init : null;
			if (init && isLength(plain(init), list)) return by <= 0;
			if (init && isLength(plain(init))) return false;
		}
		return !strict && by <= 0 && !isLength(e);
	}

	/** Whether a store may be past the end of the array. */
	private grows(n: Item, items: readonly Item[]): boolean {
		const key = plain(n.property);
		if (isLength(key, textOf(n.object))) return true;
		if (this.isWithin(n, true) || this.isRead(n, items)) return false;
		if (this.types.isListed(plain(n.object), this.program.list)) return true;
		// `const fib = [0, 1]; for (let i = 2; i < n; i++) fib[i] = ...`
		return this.emptied.isShort(n, this.isCounted(key));
	}

	/** Whether the function has read the item just before, so it is there. */
	private isRead(n: Item, items: readonly Item[]): boolean {
		const home = this.parents.functionOf(n);
		const text = textOf(n);
		const end = n.start ?? -1;
		return items.some((r) => {
			const start = r.start ?? Infinity;
			if (r === n || (r as Made).loose || start >= end || this.isStored(r)) return false;
			if (this.parents.functionOf(r) !== home || textOf(r) !== text) return false;
			const names = find(n.property, (x): x is B.Identifier => x.type === 'Identifier');
			return !names.some((x) =>
				this.types
					.binding(x)
					?.uses.some((u) => u.write && (u.id.start ?? 0) > start && (u.id.start ?? 0) < end),
			);
		});
	}
}
