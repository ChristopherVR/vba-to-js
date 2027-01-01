// The members of a class (or of an interface with methods, which VBA writes as a class module of
// empty procedures that other classes `Implements`), with their types.
import type * as B from '@babel/types';
import { isActing } from './acting-types';
import { setterKind, SETTER_KIND } from '../bridge/names';
import { typeRef } from './desugar/support-call';
import { argumentsOf, dictionaryType } from './object-types';
import {
	bothShapes,
	collectionOf,
	fieldsShape,
	iteratedOf,
	joinTypes,
	isPlain,
	isStructured,
	keyOf,
	part,
	tupleType,
	type Shape,
} from './shapes';
import type { Said } from './desugar/type-parameters';
import type { Takes, VbaType } from './types';
import {
	BIGINT,
	CALLABLE,
	argumentTypes,
	dictType,
	heldArray,
	listType,
	regexType,
	typeNamed,
	VARIANT,
} from './types';

/** What `new` makes of the library that is no object of a class in VBA. */
const LIBRARY = new Set(['Date', 'RegExp', 'Error', 'Promise', 'String', 'Number', 'Boolean']);

/** The type of a field that need not have a value: only a Variant holds undefined. */
const leftOut = (t: VbaType): VbaType =>
	t.object && !t.list
		? { ...t, undef: true }
		: t.list || t.array || t.name === 'Variant'
			? t
			: { ...t, missing: true };

/** The type a hand-written field without an annotation has from its initial value. */
export function initialType(
	v: B.Expression | null | undefined,
	types?: TypeReader,
	read = (e: B.Node | null): VbaType | null => initialType(e as B.Expression | null, types),
): VbaType | null {
	const inside = (e: B.Node | null): VbaType | null => part(read(e));
	switch (v?.type) {
		case 'NewExpression': {
			const name = v.callee.type === 'Identifier' ? v.callee.name : '';
			const args = argumentsOf(v);
			const given = args.length && types && dictionaryType(name, args, (t) => types.typeOf(t));
			if (given) return given;
			if (/^(?:Weak)?(?:Map|Set)$/.test(name)) {
				const dict = name.endsWith('Map') ? 'map' : 'set';
				const from = v.arguments[0] ? read(v.arguments[0]) : null;
				return from?.dict === dict ? from : collectionOf(dict, part(from?.list));
			}
			if (name === 'Object') return dictType('record');
			if (name === 'Array') return listType(VARIANT);
			if (name === 'RegExp') return regexType();
			if (name === 'Date' && types && !types.typeOf(typeRef('Date'))?.object)
				return typeNamed('Date');
			return name && !LIBRARY.has(name)
				? { ...typeNamed(name), object: true, ...(args.length && { args }) }
				: null;
		}
		case 'ObjectExpression':
			return literalType(v, inside);
		case 'ArrayExpression': {
			// What a number or a text is may change: only the objects inside tell something.
			const items = v.elements.map((e) =>
				e?.type === 'SpreadElement' ? iteratedOf(read(e.argument)) : inside(e),
			);
			const pairs = pairsOf(v, inside);
			// `[row.name, row]`: a key and what it stands for.
			const [key, value] = items;
			if (items.length === 2 && v.elements.every((e) => e && e.type !== 'SpreadElement'))
				if (!pairs && !isStructured(key) && isStructured(value))
					return tupleType([key ?? null, value]);
			const item = pairs ?? (items.length ? items.reduce(joinTypes) : null);
			return listType(item && (item.object || item.list) ? item : VARIANT);
		}
		case 'TSAsExpression': {
			const isFixed = isConstType(v.typeAnnotation);
			// The items of `['a', 'b'] as const` stay what they are.
			if (isFixed && v.expression.type === 'ArrayExpression') {
				const items = v.expression.elements.map((e) =>
					e?.type === 'SpreadElement' ? null : inside(e),
				);
				const item = items.length ? items.reduce(joinTypes) : null;
				const isList = v.expression.elements.every((e) => e && e.type !== 'SpreadElement');
				if (item && !pairsOf(v.expression, inside))
					return isList && items.some(isStructured) ? tupleType(items) : listType(item);
			}
			const said = types && !isFixed && types.typeOf(v.typeAnnotation);
			return said ? heldArray(said) : read(v.expression);
		}
		case 'TSNonNullExpression':
		case 'TSSatisfiesExpression':
		case 'ParenthesizedExpression':
			return read(v.expression);
		case 'StringLiteral':
		case 'TemplateLiteral':
			return typeNamed('String');
		case 'NumericLiteral':
			return typeNamed('Double');
		case 'BooleanLiteral':
			return typeNamed('Boolean');
		case 'ArrowFunctionExpression':
		case 'FunctionExpression':
			return CALLABLE;
		case 'BigIntLiteral':
			return BIGINT;
		case 'RegExpLiteral':
			return regexType({ flags: v.flags });
		default:
			return null;
	}
}

/** The type of the pairs of `[['k', { a: 1 }], ['l', b]]`, whose items have types of their own. */
export function pairsOf(
	e: B.ArrayExpression,
	typeOf: (e: B.Node) => VbaType | null,
): VbaType | null {
	const pairs = e.elements.map((p) =>
		p?.type === 'ArrayExpression' &&
		p.elements.length === 2 &&
		p.elements.every((i) => i && i.type !== 'SpreadElement')
			? p.elements.map((i) => typeOf(i as B.Expression))
			: null,
	);
	if (!pairs.length || !pairs.every((p) => p)) return null;
	const at = (i: number): VbaType | null => pairs.map((p) => p?.[i] ?? null).reduce(joinTypes);
	const [key, value] = [at(0), at(1)];
	return isStructured(value) ? tupleType([key, value]) : null;
}

/** `as const`. */
export const isConstType = (t: B.TSType): boolean =>
	t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' && t.typeName.name === 'const';

/** The Dictionary an object literal is, with what each property holds. */
export function literalType(o: B.ObjectExpression, typeOf: (e: B.Node) => VbaType | null): VbaType {
	const fields = new Map<string, VbaType | null>();
	const spread: Shape[] = [];
	for (const p of o.properties) {
		if (p.type === 'SpreadElement') {
			const from = typeOf(p.argument);
			if (from?.shape) spread.unshift(from.shape);
			else spread.length = 0;
			// What is spread later replaces what is there.
			for (const name of fields.keys())
				if (!from?.shape || from.shape.field(name)) fields.set(name, null);
			continue;
		}
		const name = keyOf(p.key, p.computed);
		if (name === null) continue;
		const t = p.type === 'ObjectProperty' ? typeOf(p.value) : null;
		fields.set(name, p.type === 'ObjectProperty' && p.value.type === 'NullLiteral' ? null : t);
	}
	const own = fieldsShape(fields);
	return { ...dictType('record'), shape: spread.length ? bothShapes([own, ...spread]) : own };
}

export interface MemberInfo {
	readonly name: string;
	readonly kind: 'field' | 'method' | 'property' | 'event';
	readonly type: VbaType | null;
	/** How a store into a property is written, when it has a `set` accessor. */
	setter?: 'let' | 'set';
	/** Whether the property takes an object as well as a value: it has both procedures. */
	takesAny?: boolean;
	/** Whether the property has no setter and gives a list made for it: `get log() { return [...log]; }`. */
	givesCopy?: boolean;
	/** What the arguments of a method are. */
	readonly takes?: Takes;
	/** Whether a method has no parameters. */
	readonly isBare?: boolean;
}

export interface ClassInfo {
	readonly name: string;
	/** Members by lower-case name; `get_X`/`let_X`/`set_X` methods are listed as property `X`. */
	readonly members: Map<string, MemberInfo>;
	readonly implements: readonly string[];
	/** What the arguments of the constructor are. */
	readonly constructs?: Takes;
	/** The members of a generic class as they were written, by the lower-case name they have now. */
	readonly said?: ReadonlyMap<string, readonly NonNullable<Said['said']>[]>;
}

const MAKES =
	/^(?:map|filter|slice|concat|flat|flatMap|split|toSorted|toReversed|from|keys|values|entries)$/;

/** Whether all that a getter returns is an array made there. */
function givesNewList(m: B.ClassMethod): boolean {
	const isNew = (e: B.Node | null | undefined): boolean => {
		if (e?.type === 'ArrayExpression') return true;
		const at = e?.type === 'CallExpression' ? e.callee : null;
		if (at?.type !== 'MemberExpression' || at.property.type !== 'Identifier') return false;
		const { name } = at.property;
		return MAKES.test(name) || (/^(?:sort|reverse|fill)$/.test(name) && isNew(at.object));
	};
	const [only, ...more] = m.body.body;
	return !more.length && only?.type === 'ReturnStatement' && isNew(only.argument);
}

/** What the class reader needs of the program. */
export interface TypeReader {
	typeOf(t: B.TSType | null | undefined): VbaType | null;
}

const lower = (s: string): string => s.toLowerCase();

/** Whether an interface is a VBA interface class, as one that declares methods, not only fields (a `Type`). */
export const isMethodInterface = (d: B.TSInterfaceDeclaration): boolean => isActing(d.body);

/** The type of a field without an annotation: also a class, for `log = new Log()`. */
function valueType(v: B.Expression | null | undefined, types: TypeReader): VbaType | null {
	const known = initialType(v, types);
	if (known || v?.type !== 'NewExpression' || v.callee.type !== 'Identifier') return known;
	const t = { type: 'TSTypeReference', typeName: v.callee } as B.TSTypeReference;
	const type = types.typeOf(t);
	return type?.object ? type : null;
}

const returnType = (
	t: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null | undefined,
	types: TypeReader,
): VbaType | null => (t?.type === 'TSTypeAnnotation' ? types.typeOf(t.typeAnnotation) : null);

/** Whether a `set` accessor is a Property Let or a Property Set. */
export function setterOf(m: B.ClassMethod, types: TypeReader): 'let' | 'set' {
	for (const { value } of m.body.directives)
		if (value.value === `${SETTER_KIND}let`) return 'let';
		else if (value.value === `${SETTER_KIND}set`) return 'set';
	const p = m.params[0];
	const t = p?.type === 'Identifier' ? returnType(p.typeAnnotation, types) : null;
	return setterKind(t?.object === true && !t.array && !t.list);
}

/** Whether a hand-written `set` accessor may be given an object, or null, where it takes a Variant. */
export function takesAny(m: B.ClassMethod, types: TypeReader): boolean {
	if (setterOf(m, types) === 'set') return false;
	const t = argumentTypes(m.params, (x) => types.typeOf(x))(0) ?? VARIANT;
	// (null is Nothing.)
	return !!t.nul || (!t.plain && (isPlain(t) || !!t.base));
}

/** The members of a class or a method interface. */
export function classInfoOf(
	d: B.ClassDeclaration | B.TSInterfaceDeclaration,
	types: TypeReader,
	handwritten = false,
): ClassInfo {
	const members = new Map<string, MemberInfo>();
	const said = saidOf(d);
	const paramsOf = (m: B.ClassMethod | B.TSMethodSignature): readonly B.Node[] =>
		m.type === 'ClassMethod' ? m.params : m.parameters;
	const takes = (m: B.ClassMethod | B.TSMethodSignature): Takes =>
		argumentTypes(m.type === 'ClassMethod' ? m.params : m.parameters, (t) => types.typeOf(t));
	const add = (
		name: string,
		kind: MemberInfo['kind'],
		type: VbaType | null,
		method?: B.ClassMethod | B.TSMethodSignature,
	): void => {
		const known = members.get(lower(name));
		if (!known)
			members.set(lower(name), {
				...{ name, kind, type },
				...(method && { takes: takes(method), isBare: paramsOf(method).length === 0 }),
			});
		// A setter may come before the getter that says the type.
		else if (!known.type && type && handwritten) members.set(lower(name), { ...known, type });
	};
	if (d.type === 'TSInterfaceDeclaration') {
		for (const m of d.body.body) {
			if (m.type !== 'TSMethodSignature' && m.type !== 'TSPropertySignature') continue;
			if (m.key.type !== 'Identifier') continue;
			if (m.type === 'TSMethodSignature')
				add(m.key.name, 'method', returnType(m.typeAnnotation, types), m);
			else if (m.type === 'TSPropertySignature') {
				const t = m.typeAnnotation?.typeAnnotation;
				const type = types.typeOf(t) ?? VARIANT;
				const held = handwritten ? heldArray(type) : type;
				add(m.key.name, 'property', handwritten && m.optional ? leftOut(held) : held);
			}
		}
		const ext = (d.extends ?? []).flatMap((i) =>
			i.expression.type === 'Identifier' ? [i.expression.name] : [],
		);
		return { name: d.id.name, members, implements: ext, ...said };
	}
	for (const m of d.body.body) {
		for (const p of handwritten && m.type === 'ClassMethod' ? m.params : []) {
			const own = p.type === 'TSParameterProperty' ? p.parameter : null;
			const id = own?.type === 'AssignmentPattern' ? own.left : own;
			if (id?.type !== 'Identifier') continue;
			const said = heldArray(returnType(id.typeAnnotation, types) ?? VARIANT);
			add(id.name, 'field', id.optional ? leftOut(said) : said);
		}
		if (m.type === 'ClassProperty' && !m.computed && m.key.type === 'Identifier') {
			const isEvent =
				m.value?.type === 'NewExpression' &&
				m.value.callee.type === 'Identifier' &&
				m.value.callee.name === 'VbEvent';
			const t =
				m.typeAnnotation?.type === 'TSTypeAnnotation' ? m.typeAnnotation.typeAnnotation : null;
			const declared =
				(t ? types.typeOf(t) : handwritten ? valueType(m.value, types) : null) ?? VARIANT;
			add(
				m.key.name,
				isEvent ? 'event' : 'field',
				isEvent
					? null
					: !handwritten
						? declared
						: m.optional
							? leftOut(heldArray(declared))
							: heldArray(declared),
			);
		} else if (
			m.type === 'ClassMethod' &&
			!m.computed &&
			m.key.type === 'Identifier' &&
			m.kind !== 'constructor'
		) {
			const accessor = /^(get|let|set)_(.+)$/.exec(m.key.name);
			const p = m.kind === 'set' && handwritten ? m.params[0] : undefined;
			const type = returnType(p?.type === 'Identifier' ? p.typeAnnotation : m.returnType, types);
			if (m.kind === 'get' || m.kind === 'set') {
				add(m.key.name, 'property', type && handwritten ? heldArray(type) : type);
				const member = members.get(lower(m.key.name));
				if (m.kind === 'get' && member && !member.setter && givesNewList(m))
					member.givesCopy = true;
				if (m.kind === 'set' && member) {
					delete member.givesCopy;
					member.setter = setterOf(m, types);
					if (handwritten && takesAny(m, types)) member.takesAny = true;
				}
			} else if (accessor)
				add(accessor[2] as string, 'property', accessor[1] === 'get' ? type : null);
			else add(m.key.name, 'method', type, m);
		} else if (m.type === 'ClassMethod' && handwritten)
			for (const p of m.params) {
				if (p.type !== 'TSParameterProperty') continue;
				const id = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				if (id.type !== 'Identifier') continue;
				const type = returnType(id.typeAnnotation, types);
				const said = type && heldArray(type);
				add(id.name, 'field', said && id.optional ? leftOut(said) : said);
			}
	}
	const implementsList = (d.implements ?? []).flatMap((i) =>
		i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier'
			? [i.expression.name]
			: [],
	);
	const made = d.body.body.find((m) => m.type === 'ClassMethod' && m.kind === 'constructor');
	return {
		...{ name: d.id?.name ?? '', members, implements: implementsList, ...said },
		...(made && { constructs: takes(made as B.ClassMethod) }),
	};
}

/** What the members of a generic class said of its type parameters. */
function saidOf(d: B.ClassDeclaration | B.TSInterfaceDeclaration): Pick<ClassInfo, 'said'> | null {
	const all = new Map<string, NonNullable<Said['said']>[]>();
	for (const m of d.body.body) {
		const { said } = m as Said;
		const key = (m as { key?: B.Node }).key;
		if (!said || key?.type !== 'Identifier') continue;
		all.set(lower(key.name), [...(all.get(lower(key.name)) ?? []), said]);
	}
	return all.size ? { said: all } : null;
}
