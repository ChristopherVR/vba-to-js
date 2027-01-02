// `Object.defineProperty(store, key, { get, set })` with a key that is known when the program runs,
// as stores with computed values have them. VBA writes a property by its name, so the object is a
// proxy of its values that asks a map of accessors first (proxies.ts writes its class).
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { ownNamesOf } from './globals';
import type { HandFile } from './files';
import { isMember, memberName } from './methods';
import { nameOf } from './name-index';
import { bindsThis, copyOf, find, id, isFunction, keyName, rewrite } from './rewrite';
import { Bindings, type Binding } from './steps/bindings';
import { code } from './steps/code';

const MADE = `
const $own = $init;
const $accessors = new Map();
const $name = new Proxy($own, {
	get(own, key) {
		const found = $accessors.get(key);
		if (!found) return own[key];
		return found.get ? found.get() : undefined;
	},
	set(own, key, value) {
		const found = $accessors.get(key);
		if (!found) own[key] = value;
		else if (found.set) found.set(value);
		return true;
	},
});`;

/** What a descriptor says: its accessors, and whether the key is listed. */
interface Descriptor {
	readonly get: B.Expression | null;
	readonly set: B.Expression | null;
	readonly isListed: boolean;
}

interface Definition {
	readonly call: B.CallExpression;
	readonly of: B.Identifier;
	readonly key: B.Expression;
	readonly descriptor: Descriptor;
}

/** `get() { ... }` of a descriptor as a function; `this` in it is the object. */
function accessor(p: B.Node, object: string): B.Expression | null {
	if (p.type === 'ObjectProperty') {
		const v = plain(p.value) as B.Expression;
		if (isFunction(v) && v.type !== 'ArrowFunctionExpression') ofObject(v, object);
		return v;
	}
	if (p.type !== 'ObjectMethod' || p.kind !== 'method') return null;
	ofObject(p, object);
	const { params, body, loc } = p;
	const made = { type: 'FunctionExpression', id: null, params, body, async: false };
	return { ...made, generator: false, loc } as unknown as B.Expression;
}

function ofObject(f: B.Function, object: string): void {
	rewrite(f.body, (n) => {
		if (bindsThis(n)) return false;
		return n.type === 'ThisExpression' ? Object.assign(id(object), { loc: n.loc }) : undefined;
	});
}

function descriptorOf(node: B.Node | undefined, object: string): Descriptor | null {
	const o = node && plain(node);
	if (o?.type !== 'ObjectExpression') return null;
	let get: B.Expression | null = null;
	let set: B.Expression | null = null;
	let isListed = false;
	for (const p of o.properties) {
		const name = keyName(p);
		const value = p.type === 'ObjectProperty' ? plain(p.value) : null;
		if (name === 'get') get = accessor(p, object);
		else if (name === 'set') set = accessor(p, object);
		else if (name === 'enumerable' && value?.type === 'BooleanLiteral') isListed = value.value;
		else if (name !== 'configurable') return null;
	}
	return get || set ? { get, set, isListed } : null;
}

/** `Object.defineProperty(api, ...)` */
function definedOn(n: B.Node): { call: B.CallExpression; of: B.Identifier } | null {
	if (n.type !== 'CallExpression' || !isMember(n.callee) || n.arguments.length !== 3) return null;
	if (memberName(n.callee) !== 'defineProperty' || n.callee.computed) return null;
	if (!/^(?:Object|Reflect)$/.test(nameOf(n.callee.object) ?? '')) return null;
	const of = plain(n.arguments[0] as B.Node);
	return of.type === 'Identifier' ? { call: n, of } : null;
}

/** Whether a variable holds an object that is made where it is declared, without methods. */
function isObject(b: Binding | undefined): b is Binding & { node: B.VariableDeclarator } {
	if (b?.node.type !== 'VariableDeclarator' || b.uses.some((u) => u.write)) return false;
	const { init } = b.node;
	return (
		init?.type === 'ObjectExpression' &&
		init.properties.every((p) => p.type === 'ObjectProperty' && !isFunction(p.value))
	);
}

export function namedAccessors(files: readonly HandFile[], names: NameAllocator): void {
	for (const file of files) {
		const { program } = file;
		const calls = find(program, (n): n is B.CallExpression => !!definedOn(n));
		if (!calls.length || ownNamesOf(file).has('Proxy')) continue;
		const bindings = new Bindings(program);
		const objects = new Map<Binding & { node: B.VariableDeclarator }, Definition[] | null>();
		for (const n of calls) {
			const { call, of } = definedOn(n) as { call: B.CallExpression; of: B.Identifier };
			const b = bindings.of(of);
			if (!isObject(b) || objects.get(b) === null) continue;
			const key = plain(call.arguments[1] as B.Node) as B.Expression;
			const descriptor = descriptorOf(call.arguments[2], of.name);
			objects.set(b, descriptor && [...(objects.get(b) ?? []), { call, of, key, descriptor }]);
		}
		for (const [b, all] of objects) {
			// (Names that are written out are members of a class: own-properties.ts.)
			if (!all?.some((d) => d.key.type !== 'StringLiteral')) continue;
			const own = names.fresh(`${b.name}Own`);
			const accessors = names.fresh(`${b.name}Accessors`);
			const made = code(MADE, {
				...{ own, accessors, name: b.name, init: b.node.init as B.Expression },
			});
			rewrite(program, (n) => {
				const list = (n as { body?: unknown }).body;
				if (Array.isArray(list)) spread(list as B.Statement[], b.node, made);
				const d = all.find((x) => x.call === n);
				if (!d) return undefined;
				const { get, set, isListed } = d.descriptor;
				const none = id('undefined');
				const given = { accessors, key: d.key, get: get ?? none, set: set ?? none };
				// (A key that is listed has a place among the values, with what Node prints for it.)
				const kind = get && set ? '[Getter/Setter]' : get ? '[Getter]' : '[Setter]';
				const [s] = isListed
					? code('($accessors.set($key, { get: $get, set: $set }), ($own[$again] = $shown));', {
							...{ ...given, own, again: copyOf(d.key), shown: shownAs(kind) },
						})
					: code('$accessors.set($key, { get: $get, set: $set });', given);
				return (s as B.ExpressionStatement).expression;
			});
		}
	}
}

/** A text that is printed as it is, without quotes. */
const shownAs = (text: string): B.Expression =>
	({ type: 'StringLiteral', value: `\0${text}` }) as B.StringLiteral;

/** Puts the statements that make the object where it is declared. */
function spread(list: B.Statement[], d: B.VariableDeclarator, made: readonly B.Statement[]): void {
	const at = list.findIndex((s) => s.type === 'VariableDeclaration' && s.declarations.includes(d));
	const s = list[at];
	if (s?.type !== 'VariableDeclaration') return;
	const i = s.declarations.indexOf(d);
	const part = (from: number, to: number): B.Statement[] => {
		const declarations = s.declarations.slice(from, to);
		return declarations.length ? [{ ...s, declarations }] : [];
	};
	list.splice(at, 1, ...part(0, i), ...made, ...part(i + 1, s.declarations.length));
}
