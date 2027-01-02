// What the analysis of shared arrays knows of the program besides its text: which names are which
// variables, what a call runs, and what the methods of arrays do.
import type * as B from '@babel/types';
import type { ProgramInfo } from '../program-info';
import { find, isFunction, type Made } from '../desugar/rewrite';
import { patternNames, type Binding } from '../desugar/steps/bindings';
import type { StaticTypes } from '../static-types';
import type { VbaType } from '../types';
import { plain } from './events';
import type { Kind } from './heap';
import { Parents } from '../parents';
import { Texts } from './texts';

const lower = (s: string): string => s.toLowerCase();

/** Methods that change the array they are called on. */
export const CHANGING: ReadonlySet<string> = new Set([
	...['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'],
]);

/** Methods whose callback runs in place, for each item. */
export const WALKING: ReadonlySet<string> = new Set([
	...['forEach', 'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'flatMap'],
	...['reduce', 'reduceRight', 'sort'],
]);

const LIBRARY = new Set([
	...[
		'console',
		'Math',
		'JSON',
		'Object',
		'Number',
		'String',
		'Date',
		'Array',
		'Boolean',
		'Reflect',
	],
	...[
		'parseInt',
		'parseFloat',
		'isNaN',
		'isFinite',
		'Symbol',
		'BigInt',
		'Promise',
		'RegExp',
		'Debug',
	],
]);

export interface Callee {
	readonly fn: B.Function;
	/** Whether it can get an array by reference: not a function called where it is made. */
	readonly byRef: boolean;
	/** Whether `this` is the object it is called on. */
	readonly method: boolean;
}

type Hidden = B.ClassProperty | B.TSParameterProperty;

/** Whether a variable is given another array than the one it has. */
export const isReplaced = (b: Binding): boolean =>
	b.uses.some((u) => u.write && !(u.parent as Made).sameArray);

const SIMPLE = /^(?:String|Double|Long|Integer|Boolean)$/;

export class Model {
	private readonly ids = new Map<Binding, string>();
	private readonly bindings = new Map<string, Binding>();
	private readonly hidden = new Map<string, Hidden[]>();
	/** Parameters that the pass gave a name, which only get the array they had. */
	given: ReadonlySet<string> = new Set();

	constructor(
		readonly program: ProgramInfo,
		readonly types: StaticTypes,
	) {
		const isHidden = (m: { accessibility?: string | null | undefined }): boolean =>
			m.accessibility === 'private' || m.accessibility === 'protected';
		for (const m of this.files())
			for (const n of find(
				m,
				(x): x is B.ClassProperty | B.TSParameterProperty =>
					x.type === 'ClassProperty' || x.type === 'TSParameterProperty',
			)) {
				if (n.type === 'ClassProperty' && n.key.type === 'Identifier' && isHidden(n))
					this.hide(n.key.name, n);
				if (n.type === 'TSParameterProperty' && isHidden(n))
					for (const id of patternNames(n)) this.hide(id.name, n);
			}
	}

	private hide(name: string, n: Hidden): void {
		this.hidden.set(name, [...(this.hidden.get(name) ?? []), n]);
	}

	private files(): B.Program[] {
		const all = this.program.files.filter((m) => m.handwritten).map((m) => m.source.program);
		return [...new Set(all)].filter((p) => !!p);
	}

	binding(id: B.Node): Binding | undefined {
		return this.types.binding(id);
	}

	/** A name for a variable that no other has. */
	cell(b: Binding): string {
		let id = this.ids.get(b);
		if (!id) {
			this.ids.set(b, (id = `${b.name}#${this.ids.size}`));
			this.bindings.set(id, b);
		}
		return id;
	}

	bindingOf(cell: string): Binding | undefined {
		return this.bindings.get(cell);
	}

	/** Whether functions that make closures share the variable: it is a field then. */
	isCaptured(b: Binding): boolean {
		if (b.fn === null) return false;
		return b.uses.some((u) => u.fns[0] !== b.fn && !this.inPlace(u.fns, b.fn));
	}

	/** Whether the functions between a use and the declaration are written where they stand. */
	private inPlace(fns: readonly B.Node[], home: B.Node | null): boolean {
		for (const f of fns) {
			if (f === home) return true;
			if (!this.types.isWalker(f)) return false;
		}
		return true;
	}

	kind(e: B.Node | null | undefined): Kind | null {
		return this.kindOf(e ? this.types.of(e) : null);
	}

	/** Whether an expression is known to give a text, a number or a Boolean. */
	isSimple(e: B.Node): boolean {
		const t = this.types.of(e);
		if (t) return !t.list && !t.array && !t.json && SIMPLE.test(t.name);
		// `m[1]` of `const m = /^(.)/.exec(x)`, in a function of which the types are not known.
		const d = e.type === 'MemberExpression' && e.computed ? this.binding(e.object)?.node : null;
		const call = d?.type === 'VariableDeclarator' && d.init ? plain(d.init) : null;
		if (call?.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return false;
		const { object, property } = call.callee;
		const name = property.type === 'Identifier' ? property.name : '';
		const pattern = name === 'exec' ? object : name === 'match' ? call.arguments[0] : null;
		return pattern?.type === 'RegExpLiteral';
	}

	private texts: Texts | null = null;

	/** Whether a variable of which nothing says the type is used as a text is. */
	isText(e: B.Identifier): boolean {
		const b = this.binding(e);
		if (!b || this.kind(e) !== 'unknown') return false;
		this.texts ??= new Texts(new Parents(this.files()));
		return this.texts.has(b);
	}

	/** Null for a basic value, of which nothing is shared. */
	kindOf(t: VbaType | null): Kind | null {
		if (!t || t.json) return 'unknown';
		if (t.list || t.array) return 'array';
		if (t.dict) return t.dict;
		if (t.object || t.base) return 'object';
		return t.name === 'Variant' && !t.big && !t.symbol ? 'unknown' : null;
	}

	isLibrary(e: B.Node): boolean {
		if (e.type === 'Identifier') return !this.binding(e) && LIBRARY.has(e.name);
		return e.type === 'MemberExpression' && this.isLibrary(e.object);
	}

	private method(object: B.Node, name: string): B.ClassMethod | null {
		const cls = this.types.classOf(this.types.of(object));
		const body = cls && this.program.classDeclaration(cls.name)?.body.body;
		for (const m of body || [])
			if (m.type === 'ClassMethod' && m.key.type === 'Identifier' && m.key.name === name) return m;
		return null;
	}

	/** Whether a function is a procedure of its own in VBA, not only a value that `Apply` calls. */
	isProcedure(fn: B.Node): boolean {
		if (fn.type === 'ClassMethod') return fn.kind === 'method';
		return fn.type === 'FunctionDeclaration' && !!fn.id && this.binding(fn.id)?.fn === null;
	}

	/** The array of a shared list, which only the list holds. */
	isListed(e: B.Node): boolean {
		return this.types.isListed(plain(e), this.program.list);
	}

	/** The function of the program a call runs, when it is plain which. */
	callee(e: B.Node): Callee | null {
		if (isFunction(e)) return { fn: e, byRef: false, method: false };
		if (e.type === 'Identifier') {
			const b = this.binding(e);
			if (b?.kind === 'function') return { fn: b.node as B.Function, byRef: true, method: false };
			const init = b?.node.type === 'VariableDeclarator' ? b.node.init : null;
			const once = b && !b.uses.some((u) => u.write);
			return once && init && isFunction(init) ? { fn: init, byRef: true, method: false } : null;
		}
		if (e.type !== 'MemberExpression' || e.computed || e.property.type !== 'Identifier')
			return null;
		const m = this.method(e.object, e.property.name);
		return m && m.kind === 'method' ? { fn: m, byRef: true, method: true } : null;
	}

	/**
	 * The methods that `shape.draw(log)` may run besides that of the class itself: where the type is
	 * an interface or a base class, those of the classes that implement it. They may change the arrays
	 * that they are given, and those that their object has.
	 */
	implementers(e: B.Node): readonly B.ClassMethod[] {
		if (e.type !== 'MemberExpression' || e.computed || e.property.type !== 'Identifier') return [];
		const cls = this.types.classOf(this.types.of(e.object));
		if (!cls) return [];
		const { name } = e.property;
		const key = `${cls.name}.${name}`;
		const known = this.implementations.get(key) ?? this.implementationsOf(cls.name, name);
		this.implementations.set(key, known);
		return known;
	}

	private readonly implementations = new Map<string, readonly B.ClassMethod[]>();

	private implementationsOf(cls: string, name: string): readonly B.ClassMethod[] {
		const named = this.program.classes.get(lower(cls));
		return this.files()
			.flatMap((p) => find(p, (n): n is B.ClassDeclaration => n.type === 'ClassDeclaration'))
			.filter((d) => {
				const own = d.id && this.program.classes.get(lower(d.id.name));
				const above = own ? [...own.implements, ...((d as Made).above ?? [])] : [];
				return own !== named && above.some((i) => lower(i) === lower(cls));
			})
			.flatMap((d) => d.body.body)
			.filter(
				(m): m is B.ClassMethod =>
					m.type === 'ClassMethod' && m.kind === 'method' && (m.key as B.Identifier).name === name,
			);
	}

	getter(e: B.MemberExpression | B.OptionalMemberExpression): B.ClassMethod | null {
		if (e.computed || e.property.type !== 'Identifier') return null;
		const cls = this.types.classOf(this.types.of(e.object));
		if (cls?.members.get(lower(e.property.name))?.kind !== 'property') return null;
		const body = this.program.classDeclaration(cls.name)?.body.body ?? [];
		for (const m of body)
			if (m.type === 'ClassMethod' && m.kind === 'get' && m.key.type === 'Identifier')
				if (m.key.name === e.property.name) return m;
		return null;
	}

	/** The class `new C()` makes an object of. */
	made(e: B.NewExpression): B.ClassDeclaration | null {
		return e.callee.type === 'Identifier' ? this.program.classDeclaration(e.callee.name) : null;
	}

	/** Whether a field of the object `this` is written as the variable it is. */
	isOwnField(e: B.Node): boolean {
		if (e.type !== 'MemberExpression' || e.computed || e.object.type !== 'ThisExpression')
			return false;
		const cls = this.types.classOf(this.types.of(e.object));
		const name = e.property.type === 'Identifier' ? e.property.name : '';
		return cls?.members.get(lower(name))?.kind === 'field';
	}

	/** Lets all code name the fields that `code` names from outside; gives the ones that changed. */
	expose(code: B.Node): Hidden[] {
		const named = find(code, (n): n is B.MemberExpression => n.type === 'MemberExpression');
		return named.flatMap((m) => {
			if (m.object.type === 'ThisExpression' || m.property.type !== 'Identifier') return [];
			const fields = this.hidden.get(m.property.name) ?? [];
			this.hidden.delete(m.property.name);
			for (const f of fields) f.accessibility = 'public';
			return fields;
		});
	}

	/** Every function of the hand-written files that runs by itself, and the files' own statements. */
	roots(): (B.Function | B.Program)[] {
		const out: (B.Function | B.Program)[] = [];
		for (const p of this.files())
			out.push(p, ...find(p, isFunction).filter((f) => !this.types.isWalker(f)));
		return out;
	}
}
