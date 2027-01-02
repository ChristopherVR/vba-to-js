// An object literal with methods or accessors is the one object of a class of its own: its plain
// properties are fields, and what its methods use of the function around it is given to the class
// when the object is made. A variable that changes afterwards is shared (shared-variables.ts), and
// the name of the object itself is `this`.
import type * as B from '@babel/types';
import type { Grown } from './added-members';
import { isActing } from '../acting-types';
import type { LiteralPart } from './class-origin';
import { analyseCaptures, type Binding, type CaptureAnalysis } from '../substitutes/capture';
import { annotate, interfaceNamed, valueType } from './annotations';
import { spanOf } from '../source';
import type { HandFile, Project } from './files';
import { fittingType } from './fitting';
import { givenMethods, type GivenMethod } from './given-methods';
import { find, id, isFunction, keyName, member, rewrite, run, self, store } from './rewrite';
import {
	asMethod,
	bodyOf,
	handOver,
	methodOf,
	ownerOf,
	held,
	methodNames,
	named,
	ownNames,
	replace,
	signatures,
	usesThis,
} from './object-members';
import { placeType } from './object-places';
import { nameOf } from './name-index';
import type { Unlisted } from './private-names';
import { isSpreadResult } from './spread-results';
import { place, SharedVariables, sharesArray } from './shared-variables';

type Uses = ReadonlyMap<string, { readonly binding: Binding; readonly uses: Set<B.Identifier> }>;

/** A literal, with the nodes around it, innermost last. */
interface Literal {
	readonly node: B.ObjectExpression;
	readonly around: readonly B.Node[];
}

/** Whether an object literal has code of its own: a method or an accessor. */
const acts = (o: B.ObjectExpression): boolean =>
	o.properties.some((p) => p.type === 'ObjectMethod' && !p.computed);

/** What `Object.entries(o)`, `Object.values(o)`, `Object.assign({}, o)` and `{ ...o }` go through. */
function listed(n: B.Node): readonly B.Node[] | null {
	if (n.type === 'ObjectExpression')
		return n.properties.flatMap((p) => (p.type === 'SpreadElement' ? [p.argument] : []));
	if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return null;
	if (nameOf(n.callee.object) !== 'Object') return null;
	const name = nameOf(n.callee.property) ?? '';
	return /^(?:entries|values|assign)$/.test(name) ? n.arguments : null;
}

/** A method that says no `this`, which is a function wherever it stands. */
const isLoose = (m: B.ObjectMethod): boolean => m.kind === 'method' && !m.generator && !usesThis(m);

/** The class whose `this` a literal's arrows mean, and the field that holds its object. */
interface Owner {
	name: string;
	key: string;
}

export class ObjectClasses {
	private readonly shared: SharedVariables;

	constructor(
		private readonly project: Project,
		private readonly file: HandFile,
		private readonly out: B.Statement[],
		/** Takes only the literals this accepts. */
		private readonly chosen?: (o: B.ObjectExpression) => boolean,
	) {
		this.shared = new SharedVariables(project, out);
	}

	/** Gives each literal inside `root` its class, the innermost first. */
	lift(root: B.Statement): void {
		for (let guard = 0; guard < 10_000; guard++) {
			const next = this.literals(root).find((l) => !this.kept.has(l.node));
			if (!next) return;
			this.kept.add(next.node);
			const made = this.classFor(next);
			if (made) rewrite(root, (n) => (n === next.node ? made : undefined));
		}
	}

	/** Literals already looked at. */
	private readonly kept = new Set<B.Node>();

	/** The literals with code, an inner one before the one it is in. */
	private literals(root: B.Statement): Literal[] {
		const out: Literal[] = [];
		const walk = (n: B.Node, around: readonly B.Node[]): void => {
			const inside = [...around, n];
			const children: B.Node[] = [];
			rewrite(n, (c) => {
				children.push(c);
				return false;
			});
			for (const c of children) walk(c, inside);
			const isObject = n.type === 'ObjectExpression';
			if (
				isObject &&
				(this.chosen
					? this.chosen(n)
					: acts(n) ||
						this.givenBack(n, around) ||
						methodNames(this.project, this.context(n, around)))
			)
				out.push({ node: n, around });
		};
		walk(root, [this.file.program]);
		return out;
	}

	private classFor({ node: o, around }: Literal): B.Expression | null {
		const declared = methodNames(this.project, this.context(o, around));
		const untyped = this.givenBack(o, around);
		const owner = declared ? this.owner(o, around, declared) : null;
		if (declared || untyped)
			o.properties = o.properties.map((p) =>
				p.type === 'ObjectProperty' && (untyped || declared?.has(keyName(p) ?? ''))
					? (asMethod(p) ?? p)
					: p,
			);
		const givers = declared
			? givenMethods(this.project, this.file.program, o, this.context(o, around))
			: new Set<string>();
		const methods = o.properties.filter((p): p is B.ObjectMethod => p.type === 'ObjectMethod');
		const known = bodyOf(this.project, this.context(o, around));
		if (!methods.length && !(known && isActing(known))) return null;
		if (!this.chosen && methods.some((m) => m.generator)) return null;
		if (o.properties.some((p) => p.type === 'SpreadElement' || p.computed || keyName(p) === null)) {
			// `{ ...api, subscribe(l) { ... } }` is a Dictionary, whose functions need no `this`.
			if (methods.every(isLoose))
				o.properties = o.properties.map((p) => (p.type === 'ObjectMethod' ? held(p) : p));
			return null;
		}
		// `handlers[name] ?? fallback` takes a function out of a table, which a Dictionary holds.
		if (!declared && this.isTable(around) && methods.every((m) => isLoose(m))) {
			o.properties = o.properties.map((p) => (p.type === 'ObjectMethod' ? held(p) : p));
			return null;
		}
		const context = this.context(o, around);
		const contracts = [...new Set(this.contracts(context))];
		const declares = methodNames(this.project, context);
		if (context && !declares) {
			// A Dictionary, as its type says: a method that needs no `this` is a function it holds.
			if (methods.some((m) => m.kind !== 'method' || usesThis(m))) return null;
			o.properties = o.properties.map((p) => (p.type === 'ObjectMethod' ? held(p) : p));
			return null;
		}
		const parent = around.at(-1);
		const own =
			parent?.type === 'VariableDeclarator' && parent.init === o && parent.id.type === 'Identifier'
				? parent.id
				: null;
		const fn = around.find(isFunction) ?? null;
		signatures(this.project, context, methods);
		const made = place(o);
		let uses = this.captured(fn, methods);
		for (let next; (next = this.changing(uses, own, fn, made)); uses = this.captured(fn, methods))
			if (!fn || !uses.analysis || !this.shared.share(next, uses.analysis, fn, made)) {
				this.file.bag.error(
					'subset',
					`${next.name} changes while the object uses it, in a loop header or pattern that VBA cannot share with a class: copy it into a variable of the loop's body first`,
					spanOf(o),
				);
				return null;
			}
		// Within its methods the object is `this`, as nothing gives its name another value.
		const itself = own && [...uses.used].find(([, u]) => u.binding.id === own)?.[1];
		const isConst =
			!!own &&
			(around.at(-2) as B.VariableDeclaration | undefined)?.kind === 'const' &&
			parent?.type === 'VariableDeclarator';
		if (itself) replace(methods, itself.uses, () => self());
		else if (own && isConst && !fn) replace(methods, named(methods, own.name), () => self());
		return this.declare(
			o,
			methods,
			own,
			uses,
			fn,
			contracts.map((d) => d.id.name),
			owner,
			givers,
		);
	}

	/**
	 * Whether the file reads the members of the literal's variable by a name worked out, or lists or
	 * copies them.
	 */
	private isTable(around: readonly B.Node[]): boolean {
		const parent = around.at(-1);
		const name = parent?.type === 'VariableDeclarator' ? (parent.id as B.Identifier).name : null;
		let isRead = false;
		if (name)
			rewrite(this.file.program, (n, by, key) => {
				if (listed(n)?.some((e) => e.type === 'Identifier' && e.name === name)) isRead = true;
				if (n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return;
				if (!n.computed || n.object.type !== 'Identifier' || n.object.name !== name) return;
				if (n.property.type === 'StringLiteral') return;
				isRead ||= key !== 'callee' && !(by?.type === 'AssignmentExpression' && key === 'left');
			});
		return isRead;
	}

	/** Arrows that mean the `this` around the literal: the object holds that one in a field. */
	private owner(
		o: B.ObjectExpression,
		around: readonly B.Node[],
		declared: ReadonlySet<string>,
	): Owner | null {
		if (o.properties.some((p) => p.type === 'SpreadElement' || p.computed || keyName(p) === null))
			return null;
		const arrows = o.properties.flatMap((p) =>
			p.type === 'ObjectProperty' &&
			p.value.type === 'ArrowFunctionExpression' &&
			declared.has(keyName(p) ?? '') &&
			usesThis(p.value)
				? [p.value]
				: [],
		);
		const c = arrows.length ? ownerOf(arrows, around) : null;
		if (!c?.id) return null;
		const key = this.project.names.fresh('owner');
		handOver(arrows, c, key);
		// (`this` is the object of the new class from here on, so the arrows are methods of it.)
		o.properties = o.properties.map((p) =>
			p.type === 'ObjectProperty' && arrows.includes(p.value as B.ArrowFunctionExpression)
				? methodOf(p)
				: p,
		);
		return { name: c.id.name, key };
	}

	/** A captured variable that has to be shared, as what it holds changes. */
	private changing(
		{ used, analysis: a }: { used: Uses; analysis: CaptureAnalysis | null },
		own: B.Identifier | null,
		fn: B.Function | null,
		made: number,
	): Binding | undefined {
		if (!fn || !a) return undefined;
		return [...used.values()].find(({ binding }) => {
			if (binding.id === own) return false;
			const all = new Set([...a.references].flatMap(([i, b]) => (b === binding ? [i] : [])));
			return (
				this.shared.changes(binding, a, fn, made) ||
				sharesArray(this.shared.typeOf(binding, a, fn), fn, all)
			);
		})?.binding;
	}

	/** What the methods use of the functions around the literal. */
	private captured(
		fn: B.Function | null,
		methods: readonly B.ObjectMethod[],
	): { used: Uses; analysis: CaptureAnalysis | null } {
		const used = new Map<string, { binding: Binding; uses: Set<B.Identifier> }>();
		if (!fn) return { used, analysis: null };
		const analysis = analyseCaptures(fn, new Map());
		const inside = new Set(methods.flatMap((m) => find(m, (_): _ is B.Node => true)));
		for (const [use, binding] of analysis.references) {
			if (!inside.has(use) || inside.has(binding.id)) continue;
			const entry = used.get(binding.name) ?? { binding, uses: new Set() };
			entry.uses.add(use);
			used.set(binding.name, entry);
		}
		return { used, analysis };
	}

	/**
	 * Whether a function that does not say what it returns gives the literal back, with functions in
	 * it: its caller, who sees no type, calls them as the methods of an object.
	 */
	private givenBack(o: B.ObjectExpression, around: readonly B.Node[]): boolean {
		const parent = around.at(-1);
		if (parent?.type !== 'ReturnStatement' && parent?.type !== 'ArrowFunctionExpression')
			return false;
		return (
			!this.context(o, around) &&
			!isSpreadResult(this.project, around) &&
			o.properties.some(
				(p) => p.type === 'ObjectProperty' && !p.computed && keyName(p) !== null && asMethod(p),
			)
		);
	}

	/** The type the place of the literal gives it: an annotation, or what the function returns. */
	private context(o: B.ObjectExpression, around: readonly B.Node[]): B.TSType | null {
		const said = placeType(this.project, o, around);
		const isOpen = !said || /^TS(?:Any|Unknown)Keyword$/.test(said.type);
		return isOpen && !this.chosen ? (fittingType(this.project, o) ?? said) : said;
	}

	/** The interfaces with methods or accessors a type names, which VBA writes as classes to implement. */
	private contracts(t: B.TSType | null, depth = 0): B.TSInterfaceDeclaration[] {
		// `Plugin & { total(): number }`, and an alias of it.
		if (t?.type === 'TSIntersectionType') return t.types.flatMap((x) => this.contracts(x, depth));
		if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier' || depth > 9) return [];
		const d = interfaceNamed(this.project, t.typeName.name);
		if (d) return isActing(d.body) ? [d] : [];
		const alias = this.project.aliasNamed(t.typeName.name);
		return alias?.type === 'TSIntersectionType' ? this.contracts(alias, depth + 1) : [];
	}

	private declare(
		o: B.ObjectExpression,
		methods: readonly B.ObjectMethod[],
		own: B.Identifier | null,
		{ used, analysis }: { used: Uses; analysis: CaptureAnalysis | null },
		fn: B.Function | null,
		contracts: readonly string[],
		owner: Owner | null,
		givers: ReadonlySet<string>,
	): B.Expression {
		const base = own?.name ?? contracts[0] ?? 'Object';
		const { names } = this.project;
		const name = names.fresh(`${base.charAt(0).toUpperCase()}${base.slice(1)}Class`);
		const params: B.Identifier[] = [];
		const args: B.Expression[] = [];
		const body: B.ClassBody['body'] = [];
		const setup: B.Statement[] = [];
		const field = (
			key: string,
			value: B.Expression,
			isPrivate: boolean,
			t: B.TSType | null,
		): void => {
			const param = names.fresh(`${key}Value`);
			body.push({
				type: 'ClassProperty',
				key: id(key),
				value: null,
				accessibility: isPrivate ? 'private' : 'public',
				...annotate(t),
			} as unknown as B.ClassProperty);
			params.push({ ...id(param), ...annotate(t) } as B.Identifier);
			args.push(value);
			setup.push(run(store(member(self(), key), id(param))));
		};
		for (const p of o.properties)
			if (p.type === 'ObjectProperty')
				field(
					keyName(p) as string,
					p.value as B.Expression,
					givers.has(keyName(p) as string),
					valueType(p.value, this.project),
				);
		for (const [local, { binding, uses }] of used) {
			if (binding.id === own) continue;
			const key = names.fresh(`${local}Given`);
			field(
				key,
				id(local),
				true,
				fn && analysis ? this.shared.typeOf(binding, analysis, fn) : null,
			);
			replace(methods, uses, () => member(self(), key));
		}
		if (owner) {
			const t = { type: 'TSTypeReference', typeName: id(owner.name) } as B.TSTypeReference;
			field(owner.key, self(), true, t);
		}
		if (this.file.untyped)
			for (const key of new Set([...ownNames(methods), ...((o as Grown).added ?? [])]))
				if (!o.properties.some((p) => keyName(p) === key) && !body.some((m) => keyName(m) === key))
					body.unshift({
						...{ type: 'ClassProperty', key: id(key), value: null, accessibility: 'public' },
						...{ optional: true, added: true },
					} as unknown as B.ClassProperty);
		const added = body.flatMap((m) => ((m as Unlisted).added ? [keyName(m) as string] : []));
		for (const m of methods)
			body.push({ ...m, type: 'ClassMethod', static: false } as unknown as B.ClassMethod);
		if (params.length)
			body.push({
				type: 'ClassMethod',
				kind: 'constructor',
				key: id('constructor'),
				params,
				body: { type: 'BlockStatement', body: setup, directives: [] },
			} as unknown as B.ClassMethod);
		this.project.note(
			this.file,
			o,
			`An object with methods or accessors is an object of a class of its own, ${name}`,
		);
		this.out.push({
			type: 'ClassDeclaration',
			id: id(name),
			superClass: null,
			body: { type: 'ClassBody', body, ofLiteral: partsOf(o, givers, added) },
			...(contracts.length && {
				implements: contracts.map((c) => ({
					type: 'TSExpressionWithTypeArguments',
					expression: id(c),
				})),
			}),
		} as unknown as B.ClassDeclaration);
		return {
			type: 'NewExpression',
			callee: id(name),
			arguments: args,
		} as unknown as B.NewExpression;
	}
}

function partsOf(o: Grown, hidden: ReadonlySet<string>, added: readonly string[]): LiteralPart[] {
	const parts = new Map<string, string | null>();
	for (const p of o.properties) {
		const name = p.type === 'SpreadElement' ? null : keyName(p);
		if (name === null || hidden.has(name) || p.type === 'SpreadElement') continue;
		if ((p as { unlisted?: true }).unlisted) continue;
		const before = parts.get(name);
		if (p.type === 'ObjectProperty') parts.set(name, isFunction(p.value) ? called(name) : null);
		else if (p.kind === 'method') parts.set(name, called((p as GivenMethod).given ?? name));
		else if (before === '[Getter]' || before === '[Setter]') parts.set(name, '[Getter/Setter]');
		else parts.set(name, p.kind === 'get' ? '[Getter]' : '[Setter]');
	}
	for (const name of added) parts.set(name, null);
	// (What is stored later comes after what the literal says, in the order of the program.)
	const place = (name: string): number => {
		const at = o.stored?.indexOf(name) ?? -1;
		// (What only a method gives comes between the two.)
		return at < 0 && added.includes(name) ? (o.beside ?? 0) - 0.5 : at;
	};
	return [...parts]
		.map(([name, says]) => ({ name, says }))
		.sort((a, b) => place(a.name) - place(b.name));
}

const called = (name: string): string =>
	name === '(anonymous)' ? '[Function (anonymous)]' : `[Function: ${name}]`;
