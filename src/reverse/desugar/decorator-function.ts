// What a decorator of the program does to one member, worked out from its source. A standard
// decorator is a function that runs once, when the class is made: `function log(target, context)`
// gives back the function that takes the place of `target`. All it is given is known here (the name
// and kind of the member, the arguments of `@log('x')`), so its code is read with those in place:
// what is left is what it does once, the variables its functions share, and the replacement.
import type * as B from '@babel/types';
import { patternIds } from '../substitutes/scopes';
import { annotationOf } from './annotations';
import { bareOf, foldConstants, text } from './constant-folding';
import { DecoratorValues, storesIn } from './decorator-values';
import type { Project } from './files';
import { settle, truth } from './own-class';
import { block, copyOf, find, id, isFunction, member, rewrite } from './rewrite';

/** Why a decorator cannot be written; the message goes on from "A decorator has no VBA form: ". */
export class NoForm extends Error {
	constructor(
		readonly node: B.Node,
		message: string,
	) {
		super(message);
	}
}

export interface DecoratedMember {
	readonly kind: 'class' | 'method' | 'getter' | 'setter' | 'field' | 'accessor';
	readonly name: string;
	readonly isStatic: boolean;
	readonly isPrivate: boolean;
}

type Fn = B.FunctionDeclaration | B.FunctionExpression | B.ArrowFunctionExpression;

/** What a decorator is, for one member. */
export interface Specialised {
	/** Static members of the class: the variables and functions the decorator's code shares. */
	readonly shared: B.ClassBody['body'];
	/** What evaluating the decorator (`log('x')`) does, and what applying it does. */
	readonly evaluated: B.Statement[];
	readonly applied: B.Statement[];
	/** What it gives back, null for nothing. */
	readonly gives: B.Expression | null;
	/** `context.addInitializer(f)`. */
	readonly initializers: Fn[];
	/** The uses of what is decorated. */
	readonly isTarget: (n: B.Node) => boolean;
	/** The names of its first parameter when it takes apart `{ get, set }`. */
	readonly targetPart: (n: B.Node) => string | null;
	/** What an identifier stands for, to tell the `args` of the replacement. */
	readonly refersTo: (n: B.Node) => B.Identifier | null;
	/** The functions it is made of, to leave out of the program once nothing else uses them. */
	readonly source: string;
}

const isFn = (n: B.Node | null | undefined): n is Fn =>
	n?.type === 'FunctionDeclaration' ||
	n?.type === 'FunctionExpression' ||
	n?.type === 'ArrowFunctionExpression';

const isUndefined = (n: B.Node): boolean => n.type === 'Identifier' && n.name === 'undefined';

export class DecoratorFunction {
	private v!: DecoratorValues;
	private readonly initializers: Fn[] = [];
	private target: B.Identifier | null = null;
	private context: B.Identifier | null = null;
	private addInitializer: B.Identifier | null = null;
	private readonly parts = new Map<B.Identifier, string>();

	constructor(
		private readonly project: Project,
		private readonly cls: string,
		private readonly on: DecoratedMember,
		private readonly at: B.Decorator,
	) {}

	/** Reads `@log` or `@log('x')`. */
	read(): Specialised {
		const e = bareOf(this.at.expression);
		const isCall = e.type === 'CallExpression';
		const callee = bareOf(isCall ? (e.callee as B.Node) : e);
		if (callee.type !== 'Identifier')
			throw new NoForm(this.at, 'it is not named: decorate with a function of the program');
		const found = this.declared(callee.name);
		if (!found)
			throw new NoForm(
				this.at,
				`${callee.name} is not a function of the program, so what it does is not known: call a function on the object after it is created`,
			);
		const root = copyOf(found);
		this.v = new DecoratorValues(this.project, this.cls, root);
		let evaluated: B.Statement[] = [];
		let decorator: Fn = root;
		if (isCall) {
			this.arguments(root, e.arguments);
			const outer = this.run(root);
			evaluated = outer.does;
			const inner = outer.gives && this.functionOf(outer.gives, outer.functions);
			if (!inner)
				throw new NoForm(
					this.at,
					`${callee.name}(...) does not end by giving back one function: return the decorator from it`,
				);
			decorator = inner;
			this.share(outer.functions, inner);
		}
		this.decorated(decorator);
		const { does, gives, functions } = this.run(decorator);
		const result = gives && (this.functionOf(gives, functions) ?? gives);
		this.share(functions, result);
		if (result) this.settled({ type: 'File', result } as unknown as B.Node);
		for (const f of this.initializers) this.settled(f.body);
		return {
			shared: this.v.shared,
			evaluated,
			applied: does,
			gives: result && isUndefined(bareOf(result)) ? null : (result as B.Expression | null),
			initializers: this.initializers,
			isTarget: (n) => this.refersTo(n) === this.target && this.target !== null,
			targetPart: (n) => this.parts.get(this.refersTo(n) as B.Identifier) ?? null,
			refersTo: (n) => this.refersTo(n),
			source: callee.name,
		};
	}

	private declared(name: string): Fn | null {
		const d = this.project.functionNamed(name);
		if (d) return d;
		for (const { program } of this.project.files)
			for (const s of program.body) {
				const v = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
				if (v.type !== 'VariableDeclaration' || v.kind !== 'const') continue;
				for (const { id: own, init } of v.declarations)
					if (own.type === 'Identifier' && own.name === name && init) {
						const f = bareOf(init);
						return isFn(f) ? f : null;
					}
			}
		return null;
	}

	private refersTo(n: B.Node): B.Identifier | null {
		return this.v.refersTo(n);
	}

	/** The parameters of `log(prefix)`: a literal takes the place of the name, else a variable. */
	private arguments(f: Fn, args: readonly B.Node[]): void {
		f.params.forEach((p, i) => {
			const own = p.type === 'AssignmentPattern' ? p.left : p;
			const given = args[i] ?? (p.type === 'AssignmentPattern' ? p.right : id('undefined'));
			if (p.type === 'RestElement' && p.argument.type === 'Identifier') {
				const items = { type: 'ArrayExpression', elements: args.slice(i) } as B.ArrayExpression;
				this.v.variable(p.argument, copyOf(items), annotationOf(p) ?? annotationOf(p.argument));
				return;
			}
			if (own.type === 'ObjectPattern' && this.v.unpacked(own, given)) return;
			if (own.type !== 'Identifier' || given.type === 'SpreadElement')
				throw new NoForm(this.at, 'its arguments cannot be told apart: pass them one by one');
			this.v.variable(own, copyOf(given) as B.Expression, annotationOf(own));
		});
	}

	/** The parameters of the decorator itself. */
	private decorated(f: Fn): void {
		const [target, context, ...more] = f.params;
		if (more.length)
			throw new NoForm(
				this.at,
				'it takes a third parameter, as the older experimental decorators do: write it with (value, context), as TypeScript 5 has them',
			);
		if (target?.type === 'Identifier') this.target = target;
		else if (target?.type === 'ObjectPattern')
			for (const p of target.properties) {
				if (p.type !== 'ObjectProperty' || p.key.type !== 'Identifier') continue;
				const own = patternIds(p.value as B.Node)[0];
				if (own) this.parts.set(own, p.key.name);
			}
		else if (target) throw new NoForm(this.at, 'its first parameter is not a name: name it');
		if (context?.type === 'Identifier') this.context = context;
		else if (context?.type === 'ObjectPattern') {
			const from = Object.assign(id('context'), { loc: context.loc });
			this.context = from;
			this.contextParts(context);
		} else if (context) throw new NoForm(this.at, 'its second parameter is not a name: name it');
	}

	private contextParts(context: B.ObjectPattern): void {
		for (const p of context.properties) {
			const key = p.type === 'ObjectProperty' && p.key.type === 'Identifier' ? p.key.name : '';
			const own = p.type === 'ObjectProperty' ? patternIds(p.value as B.Node)[0] : undefined;
			if (own && key === 'addInitializer') {
				this.addInitializer = own;
				continue;
			}
			const value = own && this.part(key);
			if (!own || !value)
				throw new NoForm(this.at, `context.${key} is not known here: use name or kind`);
			this.v.values.set(own, value);
		}
	}

	/** `const { get, set } = target`, `const { name } = context`, `const { quiet } = options`. */
	private takesApart(p: B.Node, init: B.Node): boolean {
		const from = this.refersTo(bareOf(init));
		if (p.type !== 'ObjectPattern' || !from) return false;
		if (from === this.context) {
			this.contextParts(p);
			return true;
		}
		for (const part of p.properties) {
			const value = part.type === 'ObjectProperty' ? part.value : null;
			const own = value?.type === 'AssignmentPattern' ? value.left : value;
			const key = part.type === 'ObjectProperty' && part.key.type === 'Identifier' && part.key.name;
			if (own?.type !== 'Identifier' || !key) return false;
			const missing = value?.type === 'AssignmentPattern' ? value.right : null;
			if (from === this.target) this.parts.set(own, key);
			else {
				const known = this.v.objects.get(from);
				if (missing && !known) return false;
				const read = known
					? (known.get(key) ?? missing ?? id('undefined'))
					: member(init as B.Expression, key);
				this.v.variable(own, copyOf(read), null);
			}
		}
		return true;
	}

	/** `context.name` and what else is the same in every run. */
	private part(name: string): B.Expression | null {
		if (name === 'name') return text(this.on.name);
		if (name === 'kind') return text(this.on.kind);
		if (name === 'static') return truth(this.on.isStatic);
		return name === 'private' ? truth(this.on.isPrivate) : null;
	}

	/** Runs the body of the decorator as far as it goes in a line. */
	private run(f: Fn): {
		does: B.Statement[];
		gives: B.Expression | null;
		functions: Map<B.Identifier, Fn>;
	} {
		const functions = new Map<B.Identifier, Fn>();
		if (f.async || f.generator)
			throw new NoForm(this.at, 'it is asynchronous or a generator: write it as a plain function');
		if (f.body.type !== 'BlockStatement') {
			this.v.stores = storesIn(f.body);
			const holder = { type: 'File', e: f.body } as unknown as B.Node & { e: B.Expression };
			this.settled(holder);
			return { does: [], gives: holder.e, functions };
		}
		this.v.stores = storesIn(f);
		const does: B.Statement[] = [];
		const queue = [...f.body.body];
		while (queue.length) {
			const holder = block([queue.shift() as B.Statement]);
			this.settled(holder);
			const s = holder.body[0] as B.Statement;
			if (s.type === 'BlockStatement') queue.unshift(...s.body);
			else if (s.type === 'ReturnStatement')
				return { does, gives: s.argument ? (bareOf(s.argument) as B.Expression) : null, functions };
			else if (s.type === 'FunctionDeclaration' && s.id) functions.set(s.id, s);
			else if (s.type === 'VariableDeclaration')
				for (const { id: own, init } of s.declarations) {
					if (init && this.takesApart(own, init)) continue;
					if (own.type !== 'Identifier')
						throw new NoForm(this.at, 'it takes a value apart: give each part a name of its own');
					const value = init && bareOf(init);
					if (value && (isFn(value) || value.type === 'ClassExpression') && !this.v.changes(own))
						functions.set(own, value as Fn);
					else this.v.variable(own, init ?? null, annotationOf(own));
				}
			else if (!this.initializer(s) && s.type !== 'EmptyStatement') {
				if (returns(s))
					throw new NoForm(
						this.at,
						'what it gives back depends on more than the member it is on: return one function at its end',
					);
				does.push(s);
			}
		}
		return { does, gives: null, functions };
	}

	/** `context.addInitializer(function () { ... })`. */
	private initializer(s: B.Statement): boolean {
		const e = s.type === 'ExpressionStatement' ? s.expression : null;
		if (e?.type !== 'CallExpression') return false;
		const { callee } = e;
		if (callee.type === 'MemberExpression') {
			const { object, property } = callee;
			if (this.refersTo(object) !== this.context || !this.context) return false;
			if (property.type !== 'Identifier' || property.name !== 'addInitializer') return false;
		} else if (!this.addInitializer || this.refersTo(callee) !== this.addInitializer) return false;
		const f = e.arguments[0] && bareOf(e.arguments[0]);
		if (!isFn(f))
			throw new NoForm(this.at, 'addInitializer is not given a function: write it there');
		this.initializers.push(f);
		return true;
	}

	/** Puts what is known in the place of the names, and works out the tests that then are. */
	private settled(root: B.Node): void {
		rewrite(root, (n, parent) => {
			if (n.type === 'ObjectProperty' && n.shorthand) n.shorthand = false;
			if (
				n.type === 'MemberExpression' &&
				this.context &&
				this.refersTo(n.object) === this.context
			) {
				const name = n.property.type === 'Identifier' && !n.computed ? n.property.name : '';
				const value = this.part(name);
				if (value) return value;
				if (name === 'addInitializer') return;
				throw new NoForm(
					this.at,
					`context.${name || '[...]'} has no VBA form: use context.name, kind, static or private`,
				);
			}
			if (n.type === 'MemberExpression' && n.property.type === 'Identifier' && !n.computed) {
				const parts = this.v.objects.get(this.refersTo(n.object) as B.Identifier);
				if (parts) return copyOf(parts.get(n.property.name) ?? id('undefined'));
			}
			if (n.type === 'UnaryExpression' && n.operator === 'typeof' && this.target)
				if (this.refersTo(n.argument) === this.target && !/field|accessor/.test(this.on.kind))
					return text('function');
			if (n.type === 'MemberExpression' && this.target && this.refersTo(n.object) === this.target)
				if (n.property.type === 'Identifier' && !n.computed && n.property.name === 'name')
					return text(this.on.name);
			const own = this.refersTo(n);
			const value = own && this.v.values.get(own);
			if (value && parent && !(parent.type === 'VariableDeclarator' && parent.id === n))
				return copyOf(value);
		});
		if (this.context)
			for (const n of find(root, (x): x is B.Identifier => x.type === 'Identifier'))
				if (this.refersTo(n) === this.context && !isInitializerCall(root, n))
					throw new NoForm(this.at, 'it passes its context on: read what it needs of it first');
		foldConstants(root);
		settle(root);
	}

	/** The function an expression is, or the name of one. */
	private functionOf(e: B.Expression, functions: ReadonlyMap<B.Identifier, Fn>): Fn | null {
		const own = bareOf(e);
		if (isFn(own)) return own;
		const named = this.refersTo(own);
		return (named && functions.get(named)) ?? null;
	}

	/** Functions of the decorator that its other functions call are statics of the class. */
	private share(functions: ReadonlyMap<B.Identifier, Fn>, but: B.Node | null): void {
		for (const [own, f] of functions) {
			if (f === but) continue;
			if (!isFn(f) || find(f, (n): n is B.ThisExpression => n.type === 'ThisExpression').length)
				throw new NoForm(
					this.at,
					`its function ${own.name} uses this: move it out of the decorator`,
				);
			const name = this.project.names.fresh(own.name);
			this.v.values.set(own, member(id(this.cls), name));
			this.settled(f.body);
			this.v.shared.push({
				...f,
				type: 'ClassMethod',
				kind: 'method',
				static: true,
				key: id(name),
				computed: false,
				body:
					f.body.type === 'BlockStatement'
						? f.body
						: block([{ type: 'ReturnStatement', argument: f.body } as B.ReturnStatement]),
			} as unknown as B.ClassMethod);
		}
	}
}

const isInitializerCall = (root: B.Node, use: B.Identifier): boolean =>
	find(
		root,
		(n): n is B.MemberExpression => n.type === 'MemberExpression' && n.object === use,
	).some((n) => n.property.type === 'Identifier' && n.property.name === 'addInitializer');

/** Whether a statement leaves the function it is in. */
const returns = (s: B.Statement): boolean =>
	find(
		s,
		(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
		(n) => !isFunction(n),
	).length > 0;
