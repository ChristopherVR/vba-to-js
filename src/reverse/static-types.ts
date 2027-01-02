// The types of hand-written code read from its syntax tree alone, before a module is written: what a
// function without an annotation gives, what a callback's parameter is, what an array holds. Null
// where nothing tells it.
import type * as B from '@babel/types';
import { initialType, type ClassInfo } from './class-info';
import type { ModuleInfo } from './program-info';
import { find, isFunction, rewrite } from './desugar/rewrite';
import { moduleName } from './desugar/files';
import { ImportHomes } from './desugar/import-homes';
import { Bindings, patternNames, type Binding } from './desugar/steps/bindings';
import { ExpectedTypes } from './expected-types';
import { argumentsOf } from './object-types';
import {
	bothShapes,
	fieldOf,
	itemOf,
	iteratedOf,
	joinTypes,
	keyOf,
	maybe,
	part,
	tupleType,
	valuesOf,
} from './shapes';
import { FIELD } from './desugar/shared-lists/field';
import { inlinedFunction } from './substitutes/inline-callbacks';
import { CALLABLE, heldArray, listType, typeNamed, VARIANT, type VbaType } from './types';
import { isString } from './vba-types';

/** What the reader needs of the program. */
export interface StaticProgram {
	readonly classes: ReadonlyMap<string, ClassInfo>;
	readonly modules: ReadonlyMap<string, ModuleInfo>;
	classOf(t: VbaType | null): ClassInfo | null;
	typeOf(t: B.TSType | null | undefined): VbaType | null;
}

const lower = (s: string): string => s.toLowerCase();

const annotationOf = (n: B.Node): B.TSType | null => {
	const t = (n as B.Identifier).typeAnnotation;
	return t?.type === 'TSTypeAnnotation' ? t.typeAnnotation : null;
};

/** The methods of a text that give one. */
const ONLY_TEXTS =
	/^(?:split|toUpperCase|toLowerCase|trim|trimStart|trimEnd|padStart|padEnd|charAt|substring|substr)$/;
const TEXT =
	/^(?:trim(?:Start|End)?|to(?:Locale)?(?:Upper|Lower)Case|pad(?:Start|End)|slice|substring|substr|replace(?:All)?|repeat|concat|normalize|charAt|toString)$/;

/** Array methods that give an array of the same items. */
const SAME = /^(?:filter|slice|sort|reverse|concat|splice|toSorted|toReversed|fill|copyWithin)$/;

/** Array methods that give a callback each item, its index and the array. */
const EACH = /^(?:map|filter|forEach|some|every|find(?:Last)?(?:Index)?|flatMap)$/;

export class StaticTypes {
	private readonly bindings: Bindings[] = [];
	private readonly homes: ImportHomes;
	/** The class whose object `this` is. */
	private readonly selves = new WeakMap<B.Node, string>();
	/** The call a function is an argument of. */
	private readonly calls = new WeakMap<B.Node, B.CallExpression>();
	private readonly constants = new WeakMap<B.Node, B.VariableDeclarator>();
	/** The loop a declarator gives the item of. */
	private readonly loops = new WeakMap<B.Node, B.ForOfStatement | B.ForInStatement>();
	private readonly known = new Map<B.Node | Binding, VbaType | null>();
	private readonly results = new Map<B.Node | Binding, VbaType | null>();
	private readonly expected: ExpectedTypes;

	constructor(
		private readonly program: StaticProgram,
		programs: readonly B.Program[],
	) {
		this.expected = new ExpectedTypes({
			of: (e) => this.of(e),
			said: (n) => {
				const t = annotationOf(n);
				return t && this.held(t);
			},
			typeOf: (t) => program.typeOf(t),
			binding: (id) => this.binding(id),
			classOf: (t) => program.classOf(t),
		});
		for (const p of programs) {
			this.expected.read(p);
			this.bindings.push(new Bindings(p));
			this.read(p, null);
		}
		const named = (source: string) => program.modules.get(moduleName(`${source}.ts`).toLowerCase());
		this.homes = new ImportHomes(programs, this.bindings, (s) => named(s)?.source.program);
	}

	private read(root: B.Node, cls: string | null): void {
		rewrite(root, (n) => {
			if (n.type === 'ThisExpression' && cls) this.selves.set(n, cls);
			if (n.type === 'CallExpression')
				for (const a of [n.callee, ...n.arguments]) if (isFunction(a)) this.calls.set(a, n);
			if (n.type === 'VariableDeclarator' && n.init && isFunction(n.init))
				this.constants.set(n.init, n);
			if (n.type === 'ForOfStatement' || n.type === 'ForInStatement')
				if (n.left.type === 'VariableDeclaration')
					for (const d of n.left.declarations) this.loops.set(d, n);
			if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') {
				this.read(n.body, n.id?.name ?? null);
				return false;
			}
			return undefined;
		});
	}

	/** `list.items`, where `list` is of the class that shared arrays live in. */
	isListed(e: B.Node, list: string | null): boolean {
		if (!list || e.type !== 'MemberExpression' || e.computed) return false;
		if (e.property.type !== 'Identifier' || e.property.name !== FIELD) return false;
		return this.classOf(this.of(e.object))?.name.toLowerCase() === list.toLowerCase();
	}

	/** What an identifier stands for. */
	binding(id: B.Node): Binding | undefined {
		for (const all of this.bindings) {
			const b = all.of(id);
			if (b) return b.kind === 'import' ? (this.homes.declared(b) ?? b) : b;
		}
		return undefined;
	}

	/** The value of a variable that nothing changes and no annotation describes. */
	constantValue(id: B.Node): B.Expression | null {
		const b = this.binding(id);
		if (b?.node.type !== 'VariableDeclarator' || b.uses.some((u) => u.write)) return null;
		const { id: name, init } = b.node;
		return name.type === 'Identifier' && !name.typeAnnotation ? (init ?? null) : null;
	}

	/** The constant a function is the value of. */
	constantOf(fn: B.Node): Binding | null {
		const d = this.constants.get(fn);
		return (d?.id.type === 'Identifier' && this.binding(d.id)) || null;
	}

	/** Whether a function is written where it stands: a callback of an array method, say. */
	isWalker(fn: B.Node): boolean {
		const call = this.calls.get(fn);
		return !!call && inlinedFunction(call) === fn;
	}

	private once(
		key: B.Node | Binding,
		read: () => VbaType | null,
		found = this.known,
	): VbaType | null {
		const known = found.get(key);
		if (known !== undefined) return known;
		// What depends on itself is not known.
		found.set(key, null);
		const t = part(read());
		found.set(key, t);
		return t;
	}

	classOf(t: VbaType | null): ClassInfo | null {
		return this.program.classOf(t);
	}

	private held(t: B.TSType): VbaType | null {
		const own = this.program.typeOf(t);
		return own && heldArray(own);
	}

	/** The type of an expression of the files. */
	of(e: B.Node | null | undefined): VbaType | null {
		return e ? this.once(e, () => this.typed(e)) : null;
	}

	private typed(e: B.Node): VbaType | null {
		switch (e.type) {
			case 'Identifier': {
				const b = this.binding(e);
				return b ? this.variable(b, e.name) : null;
			}
			case 'ThisExpression': {
				const name = this.selves.get(e);
				return name ? objectOf(name) : null;
			}
			case 'ArrowFunctionExpression':
			case 'FunctionExpression':
				return { ...CALLABLE, returns: () => this.result(e) };
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				return this.member(e);
			case 'CallExpression':
			case 'OptionalCallExpression':
				return this.call(e);
			case 'ConditionalExpression':
				return this.either([e.consequent, e.alternate]);
			case 'TSNonNullExpression': {
				const t = this.of(e.expression);
				return t?.missing ? { ...t, missing: false } : t;
			}
			case 'LogicalExpression':
				return e.operator === '&&'
					? maybe(this.of(e.right))
					: this.present(joinTypes(this.of(e.left), this.of(e.right)), e.right);
			case 'AssignmentExpression':
				if (e.operator === '=') return this.of(e.right);
				// `(rows[i] ??= [])[0] = 1`
				return /^(?:\?\?|\|\|)=$/.test(e.operator) ? this.of(e.left) : null;
			case 'NewExpression': {
				if (e.callee.type !== 'Identifier') return null;
				const cls = this.program.classes.get(lower(e.callee.name));
				return cls
					? objectOf(e.callee.name, argumentsOf(e))
					: initialType(e, this.program, (n) => this.of(n));
			}
			default:
				return initialType(e as B.Expression, this.program, (n) => this.of(n));
		}
	}

	private present(t: VbaType | null, otherwise: B.Node): VbaType | null {
		return t?.missing && !this.of(otherwise)?.missing ? { ...t, missing: false } : t;
	}

	/** What several values have in common; null and undefined are a value that is not there. */
	private either(all: readonly (B.Node | null | undefined)[]): VbaType | null {
		const none = (e: B.Node | null | undefined): boolean =>
			!e || e.type === 'NullLiteral' || (e.type === 'Identifier' && e.name === 'undefined');
		const given = all.filter((e) => !none(e)).map((e) => this.of(e));
		const t = given.length ? given.reduce(joinTypes) : null;
		return given.length < all.length ? maybe(t) : t;
	}

	private member(e: B.MemberExpression | B.OptionalMemberExpression): VbaType | null {
		const object = this.of(e.object);
		if (!object) return null;
		if (e.computed && object.list) return itemOf(object, e.property);
		if (object.dict === 'record' || object.callable)
			return fieldOf(object, keyOf(e.property, e.computed))?.type ?? null;
		if (e.computed || e.property.type !== 'Identifier') return null;
		return this.classOf(object)?.members.get(lower(e.property.name))?.type ?? null;
	}

	private call(e: B.CallExpression | B.OptionalCallExpression): VbaType | null {
		const { callee } = e;
		if (callee.type === 'Identifier') {
			const b = this.binding(callee);
			if (b?.kind === 'function') return this.result(b.node as B.Function);
			return this.of(callee)?.returns?.() ?? null;
		}
		if (callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression')
			return null;
		const name = keyOf(callee.property, callee.computed) ?? '';
		const [first] = e.arguments;
		if (callee.object.type === 'Identifier' && callee.object.name === 'Object') {
			const from = this.of(first);
			if (name === 'keys') return listType(typeNamed('String'));
			if (name === 'values') return listType((from?.dict && valuesOf(from)) || VARIANT);
			if (name === 'entries' && from?.dict)
				return listType(tupleType([typeNamed('String'), valuesOf(from)]));
			if (name === 'assign' && from?.callable) {
				const given = e.arguments.slice(1).flatMap((a) => this.of(a)?.shape ?? []);
				return { ...from, shape: bothShapes([...(from.shape ? [from.shape] : []), ...given]) };
			}
			return name === 'assign' || name === 'freeze' ? from : null;
		}
		if (callee.object.type === 'Identifier' && callee.object.name === 'Array' && name === 'from') {
			const [, fn] = e.arguments;
			return listType(
				(fn ? isFunction(fn) && this.result(fn) : iteratedOf(this.of(first))) || VARIANT,
			);
		}
		const object = this.of(callee.object) ?? (this.isOfText(name) ? typeNamed('String') : null);
		if (!object) return null;
		if (object.name === 'String' && !object.array && !object.list) {
			if (name === 'split') return listType(typeNamed('String'));
			if (TEXT.test(name)) return typeNamed('String');
			if (name === 'match' && this.isGlobal(first)) return maybe(listType(typeNamed('String')));
		}
		if (object.list) {
			if (name === 'join') return typeNamed('String');
			if (SAME.test(name)) return object;
			if (/^(?:find|findLast|at|pop|shift)$/.test(name)) return maybe(part(object.list));
			if (name === 'map' && first && isFunction(first))
				return listType(this.result(first) ?? VARIANT);
			if (name === 'flatMap' && first && isFunction(first)) {
				const given = this.result(first);
				return listType(given?.list ? (part(given.list) ?? VARIANT) : VARIANT);
			}
			if (/^reduce(?:Right)?$/.test(name)) {
				const said =
					e.typeParameters?.type === 'TSTypeParameterInstantiation' && e.typeParameters.params[0];
				if (said) return this.program.typeOf(said);
				return e.arguments[1] ? this.of(e.arguments[1]) : part(object.list);
			}
			return null;
		}
		if (object.dict === 'map' && name === 'get') return maybe(object.shape?.item?.() ?? null);
		if (object.dict && name === 'values')
			return listType((object.shape?.item ?? object.shape?.key)?.() ?? VARIANT);
		if (object.dict && name === 'entries') return listType(iteratedOf(object) ?? VARIANT);
		if (object.dict && object.dict !== 'record')
			return name === 'set' || name === 'add' ? object : null;
		const own = this.member(callee);
		return own?.callable ? (own.returns?.() ?? null) : own;
	}

	/** Whether only a text has a method of this name: `path.split('.')` of who knows what. */
	private isOfText(name: string): boolean {
		if (!ONLY_TEXTS.test(name)) return false;
		return ![...this.program.classes.values()].some((c) => c.members.has(lower(name)));
	}

	/** `/x/g`, or a variable that holds it: `match` gives every text it finds. */
	private isGlobal(e: B.Node | undefined): boolean {
		const b = e?.type === 'Identifier' ? this.binding(e) : null;
		const at = b?.node.type === 'VariableDeclarator' ? b.node.init : e;
		return at?.type === 'RegExpLiteral' && at.flags.includes('g');
	}

	private variable(b: Binding, name: string): VbaType | null {
		return this.once(b, () => {
			const { node } = b;
			if (b.kind === 'function')
				return { ...CALLABLE, returns: () => this.result(node as B.Function) };
			if (node.type === 'VariableDeclarator') {
				const loop = this.loops.get(node);
				if (loop?.type === 'ForInStatement') return typeNamed('String');
				const given = (): VbaType | null =>
					loop ? iteratedOf(this.of(loop.right)) : widened(this.of(node.init));
				return this.inPattern(node.id, name, given);
			}
			return b.kind === 'parameter' ? this.inPattern(node, name, () => this.argument(b)) : null;
		});
	}

	/** What is stored into a variable that starts as null, and that no annotation describes. */
	stored(id: B.Node): VbaType {
		const uses = this.binding(id)?.uses.filter((u) => u.write) ?? [];
		const given = uses.map(({ id: at, parent: p }) =>
			p.type === 'AssignmentExpression' && p.operator === '=' && p.left === at ? p.right : at,
		);
		const isKnown = given.length > 0 && !given.some((e) => uses.some((u) => u.id === e));
		const t = isKnown ? this.either([null, ...given]) : null;
		// (A store of a list that may still be null has to ask which it is.)
		if (t && (t.list || t.array) && !t.object) return { ...t, nullable: true };
		if (t && (t.object || t.list || t.dict)) return t;
		const isPlain = !!t && /^(?:String|Boolean|Double|Long)$/.test(t.name);
		return { ...VARIANT, nul: true, ...(isPlain && { plain: true }) };
	}

	/** Whether a `typeof` around a variable says that it is a number. */
	isTestedNumber(e: B.Node): boolean {
		return this.expected.isTestedNumber(e);
	}

	/** What a parameter without an annotation is given, by the call its function is an argument of. */
	given(p: B.Node): VbaType | null {
		const [first] = patternNames(p);
		const b = first && this.binding(first);
		return b?.kind === 'parameter' ? part(this.argument(b)) : null;
	}

	/** What the function that a parameter belongs to is given. */
	private argument({ fn, node }: Binding): VbaType | null {
		if (!fn) return null;
		const at = (fn as B.Function).params.indexOf(node as B.FunctionParameter);
		// `(...z) => ...` gets a list of what the call gives from there on.
		if (node.type === 'RestElement')
			return listType(this.expected.of(fn)?.takes?.(at) ?? undefined);
		return this.walked(fn, at) ?? this.expected.of(fn)?.takes?.(at) ?? null;
	}

	/** What a method of an array or a Dictionary gives its callback. */
	private walked(fn: B.Node, at: number): VbaType | null {
		const call = this.calls.get(fn);
		if (call?.callee.type !== 'MemberExpression') return null;
		const on = this.of(call.callee.object);
		const name = keyOf(call.callee.property, call.callee.computed) ?? '';
		if (on?.dict && name === 'forEach') {
			const key = on.shape?.key?.() ?? null;
			return at === 0 ? (on.shape?.item?.() ?? key) : key;
		}
		if (!on?.list) return null;
		if (EACH.test(name)) return at === 0 ? part(on.list) : at === 2 ? on : null;
		if (/^(?:toS|s)ort(?:ed)?$/.test(name)) return part(on.list);
		if (!/^reduce(?:Right)?$/.test(name)) return null;
		if (at === 0) return call.arguments[1] ? this.of(call.arguments[1]) : part(on.list);
		return at === 1 ? part(on.list) : at === 3 ? on : null;
	}

	/** What a pattern gives the variable `name`. */
	private inPattern(p: B.Node, name: string, given: () => VbaType | null): VbaType | null {
		if (p.type === 'AssignmentPattern')
			return this.inPattern(p.left, name, () => given() ?? this.of(p.right));
		if (p.type === 'TSParameterProperty') return this.inPattern(p.parameter, name, given);
		const said = annotationOf(p);
		const t = (): VbaType | null => {
			const own = said && this.program.typeOf(said);
			return own ? heldArray(own) : given();
		};
		const holds = (n: B.Node): boolean => patternNames(n).some((i) => i.name === name);
		if (p.type === 'Identifier') return t();
		if (p.type === 'RestElement') return p.argument.type === 'Identifier' ? t() : null;
		if (p.type === 'ObjectPattern')
			for (const x of p.properties) {
				if (!holds(x.type === 'RestElement' ? x : x.value)) continue;
				if (x.type === 'RestElement') {
					const from = t();
					return from?.dict === 'record' ? from : null;
				}
				const key = keyOf(x.key, x.computed);
				return this.inPattern(x.value, name, () => {
					const from = t();
					if (from?.dict === 'record') return fieldOf(from, key)?.type ?? null;
					return this.classOf(from)?.members.get(lower(key ?? ''))?.type ?? null;
				});
			}
		if (p.type === 'ArrayPattern')
			for (const [i, x] of p.elements.entries()) {
				if (!x || !holds(x)) continue;
				if (x.type === 'RestElement') {
					const from = t();
					// (The rest of a list that several places hold is a list of its own.)
					const cls = this.classOf(from);
					if (cls) return cls.members.get(lower(FIELD))?.type ?? null;
					return from && isString(from) && !from.list ? listType(from) : from;
				}
				const index = { type: 'NumericLiteral', value: i } as B.NumericLiteral;
				return this.inPattern(x, name, () => {
					const from = t();
					return from?.list ? itemOf(from, index) : null;
				});
			}
		return null;
	}

	/** What a function gives: its annotation, or what its `return` statements have in common. */
	result(fn: B.Function): VbaType | null {
		const read = (): VbaType | null => {
			const said = fn.returnType?.type === 'TSTypeAnnotation' ? fn.returnType.typeAnnotation : null;
			if (said) {
				const t = this.program.typeOf(said);
				return t && heldArray(t);
			}
			if (fn.async || fn.generator) return null;
			if (fn.body.type !== 'BlockStatement') return this.of(fn.body);
			const given = find(
				fn.body,
				(n): n is B.ReturnStatement => n.type === 'ReturnStatement',
				(n) => !isFunction(n) && n.type !== 'ClassBody',
			);
			if (!given.length) return null;
			const t = this.either(given.map((r) => r.argument));
			return ends(fn.body) ? t : maybe(t);
		};
		return this.once(fn, read, this.results);
	}
}

/** Whether a statement never runs to its end, as far as is plain to see. */
function ends(s: B.Node | null | undefined): boolean {
	switch (s?.type) {
		case 'ReturnStatement':
		case 'ThrowStatement':
			return true;
		case 'BlockStatement':
			return ends(s.body.at(-1));
		case 'IfStatement':
			return ends(s.consequent) && ends(s.alternate);
		case 'TryStatement':
			return ends(s.finalizer) || (ends(s.block) && (!s.handler || ends(s.handler.body)));
		case 'SwitchStatement':
			return (
				s.cases.some((c) => !c.test) &&
				s.cases.every((c) => !c.consequent.length || ends(c.consequent.at(-1)))
			);
		default:
			return false;
	}
}

const objectOf = (name: string, args: readonly B.TSType[] = []): VbaType => ({
	...typeNamed(name),
	object: true,
	...(args.length && { args }),
});

/** A variable keeps no more of a number than that it is one. */
const widened = (t: VbaType | null): VbaType | null =>
	t?.name === 'Long' ? typeNamed('Double') : t;
