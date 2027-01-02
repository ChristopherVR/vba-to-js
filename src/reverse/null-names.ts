// Which names of a program may hold null or an object. VBA cannot compare those with a text: where
// `token` is Nothing, `token = "("` raises error 91. Plain JavaScript says nowhere that a function
// gives a text or null, so this follows values by the names of variables, fields and functions.
// A name that stands for two things counts for both, which only makes a comparison longer.
import type * as B from '@babel/types';
import { plain } from './array-changes';
import { nameOf } from './desugar/name-index';
import { find, isFunction } from './desugar/rewrite';
import { supportName } from './desugar/support-call';

type Call = B.CallExpression | B.OptionalCallExpression | B.NewExpression;
type Member = B.MemberExpression | B.OptionalMemberExpression;

/** What an expression may be: null or an object itself, and as an item or a value of it. */
interface Facts {
	readonly held: boolean;
	readonly inside: boolean;
}

const NOTHING: Facts = { held: false, inside: false };
const OBJECT: Facts = { held: true, inside: false };

const either = (...all: readonly Facts[]): Facts => ({
	held: all.some((f) => f.held),
	inside: all.some((f) => f.inside),
});

const isMember = (n: B.Node): n is Member => /^(?:Optional)?MemberExpression$/.test(n.type);
const isCall = (n: B.Node): n is Call => /^(?:(?:Optional)?Call|New)Expression$/.test(n.type);

/** Methods of the library that give an item of what they are called on. */
const ITEMS = /^(?:get|pop|shift|at|find|findLast|next)$/;
/** Those that give a list or an object, or null. */
const OBJECTS =
	/^(?:exec|match|matchAll|split|map|filter|concat|keys|values|entries|sort|reverse)$/;
/** Those that put what they get into what they are called on. */
const STORES = /^(?:push|unshift|set|add|fill|splice)$/;

/** The name of a key, if it is written in the program. */
const keyOf = (key: B.Node, computed = false): string | null =>
	key.type === 'PrivateName' ? key.id.name : nameOf(key, computed && key.type !== 'StringLiteral');

/** The name that a variable, a member or a call is followed by. */
function named(e: B.Node): string | null {
	const at = plain(e);
	if (at.type === 'Identifier') return at.name;
	return isMember(at) ? keyOf(at.property, at.computed) : null;
}

export class NullNames {
	private readonly held = new Set<string>();
	private readonly inside = new Set<string>();
	/** The functions that a name may stand for, and what each gives. */
	private readonly functions = new Map<string, Set<B.Function>>();
	private readonly results = new Map<B.Function, Facts>();
	private readonly steps: (() => void)[] = [];
	private hasGrown = false;

	constructor(programs: readonly B.Program[]) {
		for (const p of programs) for (const n of find(p, (_): _ is B.Node => true)) this.read(n);
		do {
			this.hasGrown = false;
			for (const step of this.steps) step();
		} while (this.hasGrown);
	}

	/** Whether an expression may be null or an object. */
	mayBe(e: B.Node): boolean {
		return this.of(e).held;
	}

	private add(set: Set<string>, name: string | null): void {
		if (name === null || set.has(name)) return;
		set.add(name);
		this.hasGrown = true;
	}

	private names(f: B.Function, name: string | null): void {
		if (name === null) return;
		const all = this.functions.get(name) ?? new Set();
		if (all.has(f)) return;
		this.functions.set(name, all.add(f));
		this.hasGrown = true;
	}

	/** What a node of the program makes known. */
	private read(n: B.Node): void {
		if (isFunction(n)) {
			const given = this.givenBy(n);
			this.steps.push(() => this.gave(n, either(...given.map((e) => this.of(e)))));
			if ('id' in n && n.id) this.names(n, n.id.name);
			if ('key' in n) this.names(n, keyOf(n.key as B.Node, n.computed));
			this.steps.push(() => {
				for (const p of n.params) this.store(p, NOTHING);
			});
		}
		if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression')
			for (const m of n.body.body)
				if (m.type === 'ClassMethod' && m.kind === 'constructor') this.names(m, n.id?.name ?? null);
		if (n.type === 'VariableDeclarator' && n.init) this.gives(n.id, n.init);
		else if (n.type === 'AssignmentExpression') this.gives(n.left, n.right);
		else if (n.type === 'ForOfStatement') {
			const [d] = n.left.type === 'VariableDeclaration' ? n.left.declarations : [];
			this.steps.push(() => this.store(d?.id ?? n.left, this.itemsOf(n.right)));
		} else if (n.type === 'ObjectProperty' || n.type === 'ClassProperty') {
			const { value } = n;
			if (!value || /Pattern$/.test(value.type)) return;
			const key = keyOf(n.key, n.computed);
			if (isFunction(value)) this.names(value, key);
			this.steps.push(() => this.put(key, this.of(value)));
		} else if (isCall(n)) this.steps.push(() => this.call(n));
	}

	private gives(to: B.Node, from: B.Node): void {
		const f = plain(from);
		if (isFunction(f)) this.names(f, named(to));
		this.steps.push(() => this.store(to, this.of(from)));
	}

	/** The expressions that a function gives back. */
	private givenBy(f: B.Function): readonly B.Node[] {
		if (f.body.type !== 'BlockStatement') return [f.body];
		const isOwn = (n: B.Node): boolean => !isFunction(n);
		return find(f.body, (n): n is B.ReturnStatement => n.type === 'ReturnStatement', isOwn).flatMap(
			(r) => r.argument ?? [],
		);
	}

	private put(name: string | null, { held, inside }: Facts): void {
		if (held) this.add(this.held, name);
		if (inside) this.add(this.inside, name);
	}

	/** Stores a value into a variable, a member or the parts of a pattern. */
	private store(to: B.Node, value: Facts): void {
		const at = plain(to);
		const parts: Facts = { held: value.inside, inside: value.inside };
		if (at.type === 'AssignmentPattern') this.store(at.left, either(value, this.of(at.right)));
		else if (at.type === 'RestElement')
			this.store(at.argument, { ...OBJECT, inside: value.inside });
		else if (at.type === 'TSParameterProperty') this.store(at.parameter, value);
		else if (at.type === 'ArrayPattern') for (const p of at.elements) p && this.store(p, parts);
		else if (at.type === 'ObjectPattern')
			for (const p of at.properties) {
				if (p.type === 'RestElement') this.store(p, value);
				else this.store(p.value, either(parts, this.known(keyOf(p.key, p.computed))));
			}
		else if (isMember(at) && named(at) === null)
			this.put(named(at.object), { held: false, inside: value.held || value.inside });
		else this.put(named(at), value);
	}

	private known(name: string | null): Facts {
		if (name === null) return NOTHING;
		return { held: this.held.has(name), inside: this.inside.has(name) };
	}

	private itemsOf(e: B.Node): Facts {
		const { inside } = this.of(e);
		return { held: inside, inside };
	}

	/** Hands the arguments of a call to the parameters, and to the functions among them. */
	private call(n: Call): void {
		const name = named(n.callee);
		const own = name === null ? [] : [...(this.functions.get(name) ?? [])];
		const callee = plain(n.callee);
		const on = isMember(callee) ? this.of(callee.object) : NOTHING;
		const given = n.arguments.map((a) => this.of(a));
		for (const f of own)
			n.arguments.forEach((a, i) => {
				const p = f.params[i];
				if (!p) return;
				this.store(p, given[i] as Facts);
				for (const g of this.functionsOf(a)) this.names(g, named(p));
			});
		if (own.length > 0) return;
		const items = either({ held: on.inside, inside: on.inside }, ...given.filter((f) => f.inside));
		for (const a of n.arguments)
			for (const f of this.functionsOf(a)) for (const p of f.params) this.store(p, items);
		if (isMember(callee) && name !== null && STORES.test(name)) {
			const isInside = given.some((f) => f.held || f.inside);
			this.put(named(callee.object), { held: false, inside: isInside });
		}
	}

	private functionsOf(e: B.Node): readonly B.Function[] {
		const at = plain(e);
		if (isFunction(at)) return [at];
		return at.type === 'Identifier' ? [...(this.functions.get(at.name) ?? [])] : [];
	}

	/** What a function gives, as far as it is known by now (it may call itself). */
	private result(f: B.Function): Facts {
		return this.results.get(f) ?? NOTHING;
	}

	private gave(f: B.Function, facts: Facts): void {
		const before = this.result(f);
		const now = either(before, facts);
		if (now.held === before.held && now.inside === before.inside) return;
		this.results.set(f, now);
		this.hasGrown = true;
	}

	private of(e: B.Node): Facts {
		const at = plain(e);
		switch (at.type) {
			case 'ArrayExpression':
				return { held: true, inside: at.elements.some((x) => !!x && this.holds(x)) };
			case 'ObjectExpression':
				return {
					held: true,
					inside: at.properties.some((p) => 'value' in p && this.holds(p.value)),
				};
			case 'SpreadElement':
				return this.of(at.argument);
			case 'NullLiteral':
			case 'ThisExpression':
			case 'RegExpLiteral':
			case 'FunctionExpression':
			case 'ArrowFunctionExpression':
			case 'ClassExpression':
				return OBJECT;
			case 'NewExpression':
				return either(OBJECT, ...at.arguments.map((a) => this.itemsOf(a)));
			case 'ConditionalExpression':
				return either(this.of(at.consequent), this.of(at.alternate));
			case 'LogicalExpression':
				return either(this.of(at.left), this.of(at.right));
			case 'AssignmentExpression':
				return this.of(at.right);
			case 'AwaitExpression':
				return this.of(at.argument);
			case 'SequenceExpression':
				return this.of(at.expressions.at(-1) as B.Node);
			case 'CallExpression':
			case 'OptionalCallExpression':
				return this.given(at);
			case 'Identifier':
				return this.known(at.name);
			case 'MemberExpression':
			case 'OptionalMemberExpression': {
				const name = named(at);
				if (name === null) return this.itemsOf(at.object);
				// (`list.items` of a shared list is the list.)
				return name === 'items'
					? either(this.known(name), { held: false, inside: this.of(at.object).inside })
					: this.known(name);
			}
			default:
				return NOTHING;
		}
	}

	private holds(e: B.Node): boolean {
		const { held, inside } = this.of(e);
		return held || inside;
	}

	/** What a call gives. */
	private given(n: B.CallExpression | B.OptionalCallExpression): Facts {
		const name = named(n.callee);
		if (name === null) return NOTHING;
		// (`ItemsOf(list)` of the support module, and the like.)
		if (supportName(n) !== null) return either(...n.arguments.map((a) => this.of(a)));
		const own = this.functions.get(name);
		if (own?.size) return either(...[...own].map((f) => this.result(f)));
		const callee = plain(n.callee);
		if (!isMember(callee)) return NOTHING;
		const on = this.itemsOf(callee.object);
		const library = named(callee.object);
		if (library === 'JSON') return { held: name === 'parse', inside: name === 'parse' };
		if (library === 'Object' || library === 'Promise')
			return either(OBJECT, ...n.arguments.map((a) => this.of(a)));
		if (ITEMS.test(name)) return on;
		const made = n.arguments.flatMap((a) => this.functionsOf(a).map((f) => this.result(f)));
		if (name === 'reduce')
			return either(on, ...made, ...n.arguments.slice(1).map((a) => this.of(a)));
		if (!OBJECTS.test(name)) return NOTHING;
		const isInside =
			on.inside || [...made, ...n.arguments.map((a) => this.itemsOf(a))].some((f) => f.held);
		return { held: true, inside: isInside };
	}
}
