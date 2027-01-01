// What the passes over generators and iterators share: the generators and iterator classes of the
// project, the names of the members an object that steps through values has, and which of the
// optional ones the project needs.
import type * as B from '@babel/types';
import { declared, moduleName, type ClassPlace, type HandFile, type Project } from '../files';
import { find, isFunction, keyName, rewrite } from '../rewrite';
import { Bindings, type Binding } from './bindings';
import { Kinds } from './kinds';
import { FieldTypes } from './types';

export type GeneratorNode =
	| B.FunctionDeclaration
	| B.FunctionExpression
	| B.ClassMethod
	| B.ObjectMethod;

/** A generator, or a class of the project whose objects are iterators (`next` written by hand). */
export interface Source {
	readonly file: HandFile;
	/** The generator (null: a class). */
	readonly node: GeneratorNode | null;
	/** The class that steps through it. */
	className: string;
	/** Whether it is written as such a class, not as a function that collects its values. */
	lazy: boolean;
	/** Whether leaving it early has something to run (a `finally` around a `yield`, a `return`). */
	closes: boolean;
	/** The class the generator is a method of, or null. */
	readonly owner: B.ClassDeclaration | null;
}

/** The members of an object that steps through values. */
export interface Protocol {
	/** Runs to the next value: whether there is one. */
	readonly moveNext: string;
	readonly current: string;
	/** `next()`, `return()` and `throw()` as they are written in TypeScript, giving a step. */
	readonly takeNext: string;
	readonly takeReturn: string;
	readonly takeThrow: string;
	/** `return()` and `throw()` for their effect. */
	readonly finish: string;
	readonly fail: string;
	/** What `next(value)` sends. */
	readonly sent: string;
	readonly iterate: string;
	readonly iterateAsync: string;
	/** The class of `{ value, done }`. */
	readonly step: string;
}

export type Need =
	| 'takeNext'
	| 'takeReturn'
	| 'takeThrow'
	| 'finish'
	| 'fail'
	| 'sent'
	| 'step'
	| 'result';

export const isGenerator = (n: B.Node): n is GeneratorNode =>
	isFunction(n) && n.type !== 'ArrowFunctionExpression' && (n as GeneratorNode).generator === true;

export const isYield = (n: B.Node): n is B.YieldExpression => n.type === 'YieldExpression';

/** The nodes of a function (or a part of one) that are its own, not of a function in it. */
export const ownNodes = <T extends B.Node>(f: B.Node, test: (n: B.Node) => n is T): T[] =>
	find(f, test, (n) => n === f || (!isFunction(n) && n.type !== 'ClassBody'));

export class Model {
	readonly sources: Source[] = [];
	readonly needs = new Set<Need>();
	/** What is written once every need is known. */
	readonly later: (() => void)[] = [];
	readonly names: Protocol;
	readonly kinds = new Kinds(this);
	readonly types = new FieldTypes(this);
	/** The classes of the objects that hold a shared variable, by the type of its value. */
	readonly holders = new Map<string, string>();
	/** The variables that hold such an object. */
	readonly held = new Set<string>();
	/** The variables whose list is stepped through (`const it = names.values()`). */
	readonly wrapped = new Set<B.Node>();
	/**
	 * Whether a generator keeps an error as it was thrown. Its message is enough in a program where
	 * all errors are plain ones.
	 */
	readonly keepsErrors: boolean;
	private readonly byNode = new Map<B.Node, Source>();
	private readonly items = new Map<B.Node, B.TSType>();
	private readonly byClass = new Map<string, Source>();
	private bindings = new Map<HandFile, Bindings>();
	private stores: ReadonlySet<string> | null = null;
	private places: ClassPlace[] | null = null;

	constructor(readonly project: Project) {
		this.keepsErrors =
			project.drivesSteps ||
			project.files.some(({ program }) =>
				find(program, (n): n is B.Identifier => n.type === 'Identifier').some((n) =>
					/^\w+Error$/.test(n.name),
				),
			);
		const name = (base: string): string => project.names.fresh(base);
		this.names = {
			...{ moveNext: name('moveNext'), current: name('current'), takeNext: name('takeNext') },
			...{ takeReturn: name('takeReturn'), takeThrow: name('takeThrow'), finish: name('finish') },
			...{ fail: name('fail'), sent: name('sent'), iterate: name('iterate') },
			...{ iterateAsync: name('iterateAsync'), step: name('IteratorStep') },
		};
	}

	add(s: Source): void {
		this.sources.push(s);
		if (s.node) this.byNode.set(s.node, s);
		else this.byClass.set(s.className, s);
	}

	source(n: B.Node): Source | undefined {
		return this.byNode.get(n);
	}

	/** The iterator class of that name. */
	iterator(className: string): Source | undefined {
		return this.byClass.get(className);
	}

	/** Whether anything of the project is walked by its own steps. */
	get active(): boolean {
		return this.sources.some((s) => s.lazy) || this.classes.some((c) => this.isIterable(c.node));
	}

	isIterable(cls: B.Class): boolean {
		const { iterate, iterateAsync } = this.names;
		return !!(this.memberOf(cls, iterate) ?? this.memberOf(cls, iterateAsync));
	}

	/** Whether the iterator an object of the class makes is an object that steps. */
	iteratesLazily(cls: B.Class): boolean {
		const { iterate, iterateAsync } = this.names;
		const m = this.memberOf(cls, iterate) ?? this.memberOf(cls, iterateAsync);
		const source = m && this.source(m);
		return !source || source.lazy;
	}

	/** The names of a file. They are read again after a pass has changed it. */
	scope(file: HandFile): Bindings {
		let b = this.bindings.get(file);
		if (!b) this.bindings.set(file, (b = new Bindings(file.program)));
		return b;
	}

	changed(): void {
		this.bindings = new Map();
		this.places = null;
		this.stores = null;
	}

	/** A member, for `assigned`: what a holder holds is that variable's alone. */
	memberKey(object: B.Node, name: string): string {
		return object.type === 'Identifier' && this.held.has(object.name)
			? `${object.name}.${name}`
			: name;
	}

	/** The names of the members that something other than a constructor gives a new value. */
	get assigned(): ReadonlySet<string> {
		if (this.stores) return this.stores;
		const out = new Set<string>();
		for (const { program } of this.project.files)
			rewrite(program, (n) => {
				if (n.type === 'ClassMethod' && n.kind === 'constructor') return false;
				if (n.type !== 'AssignmentExpression' || n.left.type !== 'MemberExpression')
					return undefined;
				const { property } = n.left;
				if (!n.left.computed && property.type === 'Identifier')
					out.add(this.memberKey(n.left.object, property.name));
				return undefined;
			});
		return (this.stores = out);
	}

	get classes(): readonly ClassPlace[] {
		return (this.places ??= this.project.classes());
	}

	classNamed(name: string): ClassPlace | undefined {
		return this.classes.find((c) => c.name === name);
	}

	/** The type of the values a generator says it gives (`Generator<number>`). */
	itemType(f: GeneratorNode): B.TSType {
		let known = this.items.get(f);
		if (!known) {
			const t = f.returnType?.type === 'TSTypeAnnotation' ? f.returnType.typeAnnotation : null;
			known = this.types.safe(
				t?.type === 'TSTypeReference' ? t.typeParameters?.params[0] : undefined,
			);
			this.items.set(f, known);
		}
		return known;
	}

	/** A member of a class, or of a class it extends. */
	memberOf(cls: B.Class, name: string, depth = 0): B.ClassBody['body'][number] | undefined {
		const own = cls.body.body.find((m) => keyName(m) === name);
		if (own || depth > 50 || cls.superClass?.type !== 'Identifier') return own;
		const base = this.classNamed(cls.superClass.name);
		return base && this.memberOf(base.node, name, depth + 1);
	}

	/** The declaration a name stands for, in the file it is written in. */
	declaration(file: HandFile, b: Binding): { file: HandFile; binding: Binding } | null {
		if (b.kind !== 'import') return { file, binding: b };
		if (b.node.type !== 'ImportSpecifier') return null;
		const spec = b.node;
		const from = file.program.body.find(
			(s): s is B.ImportDeclaration =>
				s.type === 'ImportDeclaration' && s.specifiers.includes(spec),
		);
		const other = this.project.files.find(
			(f) => from && moduleName(f.fileName) === moduleName(`${from.source.value}.ts`),
		);
		const { imported } = spec;
		const binding =
			other &&
			this.scope(other).top.get(imported.type === 'Identifier' ? imported.name : imported.value);
		return other && binding && binding.kind !== 'import' ? { file: other, binding } : null;
	}

	/** The type an alias of the project stands for, or an interface's declaration. */
	typeNamed(name: string): B.TSTypeAliasDeclaration | B.TSInterfaceDeclaration | undefined {
		for (const { program } of this.project.files)
			for (const s of program.body) {
				const d = declared(s);
				if (
					(d.type === 'TSTypeAliasDeclaration' || d.type === 'TSInterfaceDeclaration') &&
					d.id.name === name
				)
					return d;
			}
		return undefined;
	}
}
