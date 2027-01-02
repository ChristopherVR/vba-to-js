// The functions of a program and what each does, with everything it calls: a call in an expression
// has the effects of the functions its name can reach. Names stand for functions wherever they are
// declared, so the answer is never too small; a function's own variables are left out of it.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { find, isFunction, keyName } from '../desugar/rewrite';
import type { ProgramInfo } from '../program-info';
import { CallArguments } from './arguments';
import {
	EffectFinder,
	ofItsOwn,
	type Callables,
	type Effects,
	type Found,
	type Surroundings,
} from './effects';

interface Known {
	readonly found: Found;
	/** The variables the function declares. */
	readonly declared: ReadonlySet<string>;
	readonly reads: Set<string>;
	readonly writes: Set<string>;
}

const add = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
	const list = map.get(key);
	if (list) list.push(value);
	else map.set(key, [value]);
};

const NONE: readonly B.Node[] = [];

/** The names a pattern or a parameter declares. */
export function namesIn(p: B.Node | null | undefined): string[] {
	switch (p?.type) {
		case 'Identifier':
			return [p.name];
		case 'TSParameterProperty':
			return namesIn(p.parameter);
		case 'AssignmentPattern':
			return namesIn(p.left);
		case 'RestElement':
			return namesIn(p.argument);
		case 'ArrayPattern':
			return p.elements.flatMap((e) => namesIn(e));
		case 'ObjectPattern':
			return p.properties.flatMap((o) => namesIn(o.type === 'RestElement' ? o.argument : o.value));
		default:
			return [];
	}
}

/** A new array, object, Map or Set: nothing else has it yet. */
const isMade = (e: B.Node | null | undefined): boolean =>
	e?.type === 'ArrayExpression' ||
	e?.type === 'ObjectExpression' ||
	(e?.type === 'NewExpression' &&
		e.callee.type === 'Identifier' &&
		/^(?:Array|Map|Set|Object)$/.test(e.callee.name));

export class ProgramFunctions implements Callables {
	private readonly names = new Map<string, B.Node[]>();
	private readonly methods = new Map<string, B.Node[]>();
	private readonly getters = new Map<string, B.Node[]>();
	private readonly setters = new Map<string, B.Node[]>();
	private readonly classes = new Map<string, B.Node[]>();
	/** Functions that can be values, and the names used as values. */
	private readonly held: B.Node[] = [];
	private readonly passed = new Set<string>();
	private readonly known = new Map<B.Node, Known>();
	/** Modules imported whole, and imported names that have another one here. */
	private readonly namespaces = new Set<string>();
	private readonly renamed = new Map<string, string>();

	private several: Set<string> | null = null;

	/** What the calls of the program pass. */
	readonly given: CallArguments;

	constructor(program: ProgramInfo) {
		const files = new Set(
			program.files.flatMap((f) => (f.source.program ? [f.source.program] : [])),
		);
		for (const file of files) this.collect(file);
		this.given = new CallArguments(files, program.untyped);
		for (const name of this.passed)
			for (const f of [...this.named(name), ...this.method(name)])
				if (!this.held.includes(f)) this.held.push(f);
		for (const file of files) this.describe(file, new Set());
		this.settle();
	}

	named(name: string): readonly B.Node[] {
		return this.names.get(this.renamed.get(name) ?? name) ?? NONE;
	}

	method(name: string): readonly B.Node[] {
		return this.methods.get(name) ?? NONE;
	}

	getter(name: string): readonly B.Node[] {
		return this.getters.get(name) ?? NONE;
	}

	setter(name: string): readonly B.Node[] {
		return this.setters.get(name) ?? NONE;
	}

	created(name: string): readonly B.Node[] | null {
		return this.classes.get(this.renamed.get(name) ?? name) ?? null;
	}

	values(): readonly B.Node[] {
		return this.held;
	}

	/** Whether a function or a method has several parameters, by its name in any case. */
	hasSeveral(name: string): boolean {
		this.several ??= new Set(
			[...this.names, ...this.methods].flatMap(([own, all]) =>
				all.some((f) => {
					const params = isFunction(f) && 'params' in f ? f.params : [];
					return params.length > 1 || params.at(-1)?.type === 'RestElement';
				})
					? [own.toLowerCase()]
					: [],
			),
		);
		return this.several.has(name.toLowerCase());
	}

	/** Whether a function of a name is used as a value. */
	isPassed(name: string): boolean {
		if (this.passed.has(name)) return true;
		for (const [local, own] of this.renamed)
			if (own === name && this.passed.has(local)) return true;
		return false;
	}

	/** Whether a function value has a third parameter, or takes all it is given. */
	get takesMany(): boolean {
		return this.held.some(
			(f) =>
				isFunction(f) &&
				'params' in f &&
				(f.params.length > 2 || f.params.at(-1)?.type === 'RestElement'),
		);
	}

	/** What evaluating an expression of a procedure does, with all it calls. */
	effects(e: B.Node, at: Surroundings): Effects {
		const finder = new EffectFinder(this, at);
		finder.visit(e);
		const { reads, writes, calls } = finder.found;
		for (const f of calls) {
			const known = this.known.get(f);
			for (const place of known?.reads ?? []) reads.add(place);
			for (const place of known?.writes ?? []) writes.add(place);
		}
		return ofItsOwn({ reads, writes });
	}

	/** The places a member itself is, without what it is a member of. */
	placesOf(e: B.MemberExpression, at: Surroundings): readonly string[] {
		return new EffectFinder(this, at).own(e);
	}

	private collect(file: B.Node): void {
		const holds = (
			to: B.Node | null | undefined,
			name: string | null,
			how: 'names' | 'methods',
		) => {
			if (to && name !== null && isFunction(to)) add(this[how], name, to);
		};
		find(file, (n): n is B.Node => {
			switch (n.type) {
				case 'FunctionDeclaration':
					if (n.id) add(this.names, n.id.name, n);
					break;
				case 'CallExpression':
				case 'NewExpression':
					n.arguments.forEach((a) => this.pass(a));
					break;
				case 'ArrayExpression':
					n.elements.forEach((e) => this.pass(e));
					break;
				case 'ReturnStatement':
					this.pass(n.argument);
					break;
				case 'FunctionExpression':
				case 'ArrowFunctionExpression':
				case 'ObjectMethod':
					this.held.push(n);
					if (n.type === 'ObjectMethod') add(this.methods, keyName(n) ?? '', n);
					break;
				case 'VariableDeclarator':
					if (n.id.type === 'Identifier') holds(n.init, n.id.name, 'names');
					this.pass(n.init);
					break;
				case 'AssignmentExpression':
					this.pass(n.right);
					if (n.left.type === 'Identifier') holds(n.right, n.left.name, 'names');
					else if (n.left.type === 'MemberExpression' && n.left.property.type === 'Identifier')
						holds(n.right, n.left.property.name, 'methods');
					break;
				case 'ObjectProperty':
				case 'ClassProperty':
					holds(n.value, keyName(n), 'methods');
					this.pass(n.value);
					break;
				case 'ClassMethod': {
					const to =
						n.kind === 'get' ? this.getters : n.kind === 'set' ? this.setters : this.methods;
					add(to, keyName(n) ?? '', n);
					break;
				}
				case 'ClassDeclaration':
					if (n.id) add(this.classes, n.id.name, n);
					break;
				case 'ImportSpecifier':
					if (n.imported.type === 'Identifier' && n.imported.name !== n.local.name)
						this.renamed.set(n.local.name, n.imported.name);
					break;
				case 'ImportNamespaceSpecifier':
					this.namespaces.add(n.local.name);
					break;
				default:
					break;
			}
			return false;
		});
	}

	private pass(given: B.Node | null | undefined): void {
		const e = given && plain(given);
		if (e?.type === 'Identifier') this.passed.add(e.name);
		else if (e?.type === 'MemberExpression' && e.property.type === 'Identifier')
			this.passed.add(e.property.name);
	}

	/** Finds what each function in `root` does itself. `outer` holds the variables around it. */
	private describe(root: B.Node, outer: ReadonlySet<string>): void {
		const inner = find(
			{
				type: 'File',
				body: Object.entries(root).flatMap(([k, v]) => (k === 'type' ? [] : v)),
			} as unknown as B.Node,
			(n): n is B.Node => isFunction(n) || n.type === 'ClassDeclaration',
			(n) => !isFunction(n),
		);
		for (const f of inner) {
			const declared = new Set<string>();
			const made = new Set<string>();
			if (isFunction(f)) {
				for (const p of f.params) for (const name of namesIn(p)) declared.add(name);
				find(
					{ type: 'File', body: f.body } as unknown as B.Node,
					(n): n is B.Node => {
						if (n.type === 'VariableDeclarator') {
							for (const name of namesIn(n.id)) {
								declared.add(name);
								if (n.id.type === 'Identifier' && isMade(n.init)) made.add(name);
								else made.delete(name);
							}
						} else if (n.type === 'FunctionDeclaration' && n.id) declared.add(n.id.name);
						return false;
					},
					(n) => !isFunction(n),
				);
			}
			const all = new Set([...outer, ...declared]);
			const at = this.surroundings(all, made);
			const finder = new EffectFinder(this, at);
			if (isFunction(f)) {
				for (const p of f.params) finder.visit(p.type === 'AssignmentPattern' ? p.right : null);
				if (f.type === 'ClassMethod' && f.kind === 'constructor') made.add('this');
				finder.visit(f.body);
			} else for (const m of (f as B.ClassDeclaration).body.body) this.member(m, finder);
			const { found } = finder;
			// Variables of its own are nobody else's; those of the function around it are.
			const seen = (s: Set<string>) =>
				new Set([...s].filter((p) => !p.startsWith('v:') || !declared.has(p.slice(2))));
			this.known.set(f, { found, declared, reads: seen(found.reads), writes: seen(found.writes) });
			if (isFunction(f)) this.describe(f, all);
		}
	}

	/** What making an object runs: the values of its fields, and the constructor. */
	private member(m: B.Node, finder: EffectFinder): void {
		if (m.type === 'ClassProperty' && !m.static) finder.visit(m.value);
		else if (m.type === 'ClassMethod' && m.kind === 'constructor') finder.found.calls.add(m);
	}

	private surroundings(locals: ReadonlySet<string>, made: ReadonlySet<string>): Surroundings {
		return {
			variable: (name) => (locals.has(name) ? `v:${name}` : `m:${this.renamed.get(name) ?? name}`),
			ofModule: (name, member) =>
				this.namespaces.has(name) && !locals.has(name) ? `m:${member}` : null,
			isPrimitive: (e) => /^(?:String|Numeric|Boolean|BigInt|Template)Literal$/.test(e.type),
			isArray: (e) => e.type === 'ArrayExpression',
			isOwn: () => false,
			isFresh: (name) => made.has(name),
		};
	}

	/** Adds to each function what the functions it calls do, until nothing is new. */
	private settle(): void {
		for (let more = true; more;) {
			more = false;
			for (const f of this.known.values())
				for (const c of f.found.calls) {
					const called = this.known.get(c);
					if (!called || called === f) continue;
					for (const how of ['reads', 'writes'] as const)
						for (const place of called[how]) {
							if (f[how].has(place)) continue;
							if (place.startsWith('v:') && f.declared.has(place.slice(2))) continue;
							f[how].add(place);
							more = true;
						}
				}
		}
	}
}
