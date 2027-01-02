// Objects, Maps and Sets as `Scripting.Dictionary` objects (Windows; on a Mac, add a Dictionary
// class to the project). An object literal is `TsSupport.NewObject("a", 1, "b", 2)`, `o.a` of
// one is `o("a")`, `'a' in o` is `o.Exists("a")`, `delete o.a` is `TsSupport.DictDelete(o, "a")`.
// A Map's `get` is `TsSupport.DictGet` (Empty for a missing key, which a Dictionary would add),
// `set` stores the item, `has` is `Exists`, `size` is `Count`, `keys()` and `values()` are
// `Keys` and `Items`; a Set is a Dictionary whose keys are its values. `Object.keys(o)`,
// `Object.values(o)`, `Object.entries(o)` and `Object.assign` work on the Dictionary too.
import type * as B from '@babel/types';
import { vbaIdentifier } from '../own-names';
import { parameterisedConstructor } from '../function-shape';
import type { ExpressionWriter } from '../expressions';
import { JsonPlaces } from './json-places';
import { copied, hasMember, ownerOf } from './class-members';
import { objectStatic } from './object-statics';
import { atom, PREC, stringOut, wrap, type Out } from '../syntax';
import { maybe, tupleType, valuesOf } from '../shapes';
import { dictType, listType, typeNamed, VARIANT, type VbaType } from '../types';
import { parametersOf } from '../value-functions';

const BOOLEAN = typeNamed('Boolean');

const memberName = (e: B.MemberExpression | B.OptionalMemberExpression): string | null =>
	!e.computed && e.property.type === 'Identifier' ? e.property.name : null;

/** What a weak collection of VBA does not do. */
const STRONG =
	'that holds strong references: what is in it lives until it is removed or the collection goes';

export class CollectionWriter {
	/** Stores into the parts of a parsed JSON value. */
	readonly json: JsonPlaces;

	constructor(private readonly x: ExpressionWriter) {
		this.json = new JsonPlaces(x);
	}

	private get support() {
		return this.x.ctx.generated.support;
	}

	private dictOf(e: B.Node): VbaType['dict'] {
		return this.x.kindOf(e)?.dict;
	}

	/** `{ a: 1, b }` as a Dictionary. */
	object(e: B.ObjectExpression): Out {
		let args: string[] = [];
		// What is spread, and the items between: later ones win.
		const parts: string[] = [];
		const made = (): string => `${this.support.call('NewObject')}(${args.join(', ')})`;
		for (const p of e.properties) {
			if (p.type === 'SpreadElement') {
				if (args.length > 0) parts.push(made());
				args = [];
				parts.push(copied(this.x, p.argument));
				continue;
			}
			if (p.type === 'ObjectMethod') {
				this.x.ctx.unsupported(
					p,
					p.kind === 'method'
						? 'A method in an object literal has no VBA form (a Dictionary item cannot run code): write a class with this method and create the object with new'
						: 'A getter or setter in an object literal has no VBA form (a Dictionary item cannot run code): write a class with Property procedures',
				);
				continue;
			}
			const key =
				p.key.type === 'Identifier' && !p.computed
					? stringOut(p.key.name).text
					: p.key.type === 'StringLiteral' || p.key.type === 'NumericLiteral'
						? stringOut(String(p.key.value)).text
						: `CStr(${this.x.text(p.key as B.Expression)})`;
			args.push(key, this.x.valueText(p.value as B.Expression));
		}
		this.x.ctx.substitute(
			e,
			'An object literal is a Scripting.Dictionary (Windows only; on a Mac add a Dictionary class)',
		);
		if (parts.length === 0) return atom(made());
		const isSpreads = e.properties.every((p) => p.type === 'SpreadElement');
		if (args.length > 0 || isSpreads) parts.push(made());
		return atom(`${this.support.call('MergeObjects')}(${parts.join(', ')})`);
	}

	/** `o.a` of a Dictionary-backed object, `m.size`, `s.size`. */
	member(e: B.MemberExpression | B.OptionalMemberExpression): Out | null {
		if (this.x.kindOf(e.object)?.json && !e.computed) {
			const name = memberName(e);
			if (name === null) return null;
			const from = this.x.text(e.object);
			if (name === 'length') return atom(`${this.support.call('Length')}(${from})`);
			return atom(`${this.support.call('DictGet')}(${from}, ${stringOut(name).text})`);
		}
		if (this.x.kindOf(e.object)?.json && !this.x.isString(e.property))
			return atom(
				`${this.support.call('JsonItem')}(${this.x.text(e.object)}, ${this.x.text(e.property as B.Expression)})`,
			);
		const kind = this.dictOf(e.object);
		if (!kind) {
			if (!e.computed || !this.x.ctx.handwritten || !this.x.classOf(e.object)) return null;
			// `o[k]` of a class instance: its member by name.
			this.x.ctx.substitute(
				e,
				'A member of a class instance by name is found while the program runs',
			);
			return atom(
				`${this.support.call('GetMember')}(${this.x.text(e.object)}, ${this.x.text(e.property as B.Expression)})`,
			);
		}
		const object = this.x.keyed(e.object as B.Expression);
		const name = memberName(e);
		if (kind !== 'record' && name === 'size') return atom(`${object}.Count`);
		if (kind !== 'record') return null;
		// A key that is not there must not be added by reading it.
		if (name !== null && this.json.isLoose(e))
			return atom(`${this.support.call('DictGet')}(${object}, ${stringOut(name).text})`);
		if (name !== null) return atom(`${object}(${stringOut(name).text})`);
		return atom(`${this.support.call('DictGet')}(${object}, ${this.json.nameOf(e.property)})`);
	}

	/** An assignment with a substitute target: `xs.length = 0`, `o[k] = v` of a record. */
	assignment(e: B.AssignmentExpression): string | null {
		const t = e.left;
		if (
			t.type === 'MemberExpression' &&
			t.computed &&
			this.x.ctx.handwritten &&
			this.x.classOf(t.object)
		)
			return this.byName(e, t);
		const parsed = this.json.assignment(e);
		if (parsed !== null) return parsed;
		if (t.type !== 'MemberExpression' || e.operator !== '=') return null;
		if (memberName(t) === 'length' && this.x.kindOf(t.object)?.list) {
			if (e.right.type === 'NumericLiteral' && e.right.value === 0)
				return `${this.x.text(t.object)} = Array()`;
			return `${this.support.call('ArrayResize')} ${this.x.text(t.object)}, ${this.x.text(e.right)}`;
		}
		if (t.computed && this.dictOf(t.object) === 'record') {
			const target = `${this.x.keyed(t.object as B.Expression)}(${this.json.nameOf(t.property)})`;
			return this.x.store(target, e.right, this.x.text(e.right));
		}
		return null;
	}

	/** `o[k] = v` of a class instance: the member is stored by its name. */
	private byName(e: B.AssignmentExpression, t: B.MemberExpression): string {
		const value =
			e.operator === '='
				? e.right
				: ({
						type: 'BinaryExpression',
						operator: e.operator.slice(0, -1),
						left: t,
						right: e.right,
						loc: e.loc,
					} as B.BinaryExpression);
		this.x.ctx.substitute(e, 'A store into a member of a class instance by name is CallByName');
		const call = this.x.isObject(e.right) ? 'VbSet' : 'VbLet';
		const key = this.x.text(t.property as B.Expression);
		return `CallByName ${this.x.text(t.object)}, ${key}, ${call}, ${this.x.text(value)}`;
	}

	/** `k in o`. */
	has(e: B.BinaryExpression): Out {
		const isRecord = this.dictOf(e.right) === 'record';
		const key = isRecord ? this.json.nameOf(e.left) : this.x.text(e.left as B.Expression);
		const isOpen = this.x.ctx.handwritten && !this.dictOf(e.right);
		const mayBeList =
			isOpen && (this.x.types.isUnknown(e.right) || this.x.kindOf(e.right)?.list !== undefined);
		if (mayBeList || (isOpen && this.x.ctx.program.classes.size > 0))
			return hasMember(this.x, key, e.right);
		this.x.ctx.substitute(e, 'k in o is Dictionary.Exists');
		return atom(`${wrap(this.x.write(e.right), PREC.atom)}.Exists(${key})`);
	}

	/** `delete o.a` as a value (whether it was there is not kept: true, as TypeScript gives). */
	deleteValue(e: B.UnaryExpression): Out {
		const target = this.deleteTarget(e);
		if (!target)
			return this.x.unsupported(
				e,
				'delete works on a property of an object literal (a Dictionary)',
			);
		const call = this.support.call(this.support.hasOthers ? 'DeleteMember' : 'DictDelete');
		return atom(`${call}(${target.object}, ${target.key})`);
	}

	deleteStatement(e: B.UnaryExpression): string[] {
		const target = this.deleteTarget(e);
		if (!target) {
			this.x.ctx.unsupported(e, 'delete works on a property of an object literal (a Dictionary)');
			return [];
		}
		const call = this.support.call(this.support.hasOthers ? 'DeleteMember' : 'DictDelete');
		return [`${call} ${target.object}, ${target.key}`];
	}

	private deleteTarget(e: B.UnaryExpression): { object: string; key: string } | null {
		const a = e.argument;
		if (this.json.isPart(e.argument)) return this.json.removal(e.argument);
		if (a.type !== 'MemberExpression') return null;
		if (this.dictOf(a.object) !== 'record' && !this.x.types.isUnknown(a.object))
			if (!this.support.hasOthers) return null;
		const name = memberName(a);
		return {
			object: this.x.text(a.object),
			key: name !== null ? stringOut(name).text : this.json.nameOf(a.property),
		};
	}

	/** `new Map()`, `new Set(xs)`, `new Array(n)`, `new Object()`. */
	newObject(e: B.NewExpression): Out | null {
		if (e.callee.type !== 'Identifier') return null;
		const args = e.arguments as B.Expression[];
		switch (e.callee.name) {
			case 'Map':
			case 'WeakMap': {
				this.x.ctx.substitute(
					e,
					e.callee.name === 'WeakMap'
						? `A WeakMap is a Scripting.Dictionary (Windows only) ${STRONG}`
						: 'A Map is a Scripting.Dictionary (Windows only; keys compare as VBA values)',
				);
				const init = args[0] && this.x.sub.inside.walked(args[0]);
				if (!init) return atom(`${this.support.call('NewObject')}()`);
				return atom(
					`${this.support.call('MapFromEntries')}(${this.opened(args[0], this.x.text(init))})`,
				);
			}
			case 'Set':
			case 'WeakSet':
				this.x.ctx.substitute(
					e,
					e.callee.name === 'WeakSet'
						? `A WeakSet is a Scripting.Dictionary whose keys are its values (Windows only) ${STRONG}`
						: 'A Set is a Scripting.Dictionary whose keys are its values (Windows only)',
				);
				return atom(`${this.support.call('NewSet')}(${this.items(args[0])})`);
			case 'RegExp':
				if (!this.x.ctx.handwritten) return null;
				return this.x.sub.regexps.create(e);
			case 'Object':
				if (args.length > 0) return null;
				return atom(`${this.support.call('NewObject')}()`);
			case 'Array':
				this.x.ctx.substitute(e, 'new Array(n) is an array of n Empty items');
				return atom(`${this.support.call('NewArray')}(${args[0] ? this.x.text(args[0]) : '0'})`);
			default:
				return this.construct(e, e.callee.name);
		}
	}

	/** What a Set starts with: the items of an array, or the letters of a text. */
	private items(from: B.Expression | undefined): string {
		if (!from) return '';
		const text = this.x.text(this.x.sub.inside.walked(from));
		const t = this.x.kindOf(from);
		const isText = t?.name === 'String' && !t.list && !t.array;
		return isText ? `${this.support.call('StrLetters')}(${text})` : this.opened(from, text);
	}

	/** What a Map or a Set is made from, where it may be a Map, a Set, a text or nothing. */
	private opened(from: B.Expression | undefined, text: string): string {
		const isOpen = !!from && this.x.ctx.handwritten && this.x.types.isUnknown(from);
		return isOpen && /^\w/.test(text) ? `${this.support.call('WalkedOrNone')}(${text})` : text;
	}

	/** `new C(a, b)` of a hand-written class whose constructor takes them: its factory. */
	private construct(e: B.NewExpression, name: string): Out | null {
		const program = this.x.ctx.program;
		const d = program.classDeclaration(name);
		const ctor = d ? parameterisedConstructor(d) : null;
		if (!ctor || !program.modules.get(name.toLowerCase())?.handwritten) return null;
		const init = this.x.ctx.generated.initName(name);
		const first = ctor.params.findIndex((p) => {
			const inner = p.type === 'TSParameterProperty' ? p.parameter : p;
			return inner.type === 'AssignmentPattern' || (inner.type === 'Identifier' && inner.optional);
		});
		// (Those after an optional one are optional too, as VBA has it.)
		const optional = first < 0 ? 0 : ctor.params.length - first;
		const { count, changed } = parametersOf(ctor);
		const factory = this.support.factory(vbaIdentifier(name), init, count, optional, changed);
		this.x.ctx.substitute(
			e,
			`VBA's New takes no arguments: ${factory} makes the ${name} and calls its ${init}`,
		);
		return atom(
			`${factory}(${this.x.calls.args(this.x.sub.inside.made(e, ctor.params).arguments, undefined, false, ctor.params)})`,
		);
	}

	/** Map and Set methods, and `Object.keys`/`values`/`entries`/`assign`/`freeze`. */
	call(e: B.CallExpression): Out | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const name = c.property.name;
		const args = e.arguments as B.Expression[];
		const a = (i: number): string => this.x.text(args[i] as B.Expression);
		if (
			c.object.type === 'Identifier' &&
			c.object.name === 'Object' &&
			!this.x.proc.lookup('Object')
		)
			return objectStatic(this.x, e, name, args);
		const kind = this.dictOf(c.object);
		if (!kind || kind === 'record') {
			if (kind === 'record' && name === 'hasOwnProperty')
				return atom(`${this.x.text(c.object)}.Exists(${a(0)})`);
			const isOpen = name === 'hasOwnProperty' && this.x.ctx.handwritten && args.length === 1;
			if (isOpen) return atom(`${this.support.call('HasKey')}(${this.x.text(c.object)}, ${a(0)})`);
			return null;
		}
		if (/^(?:set|add|clear)$/.test(name)) return this.changed(e, c);
		const d = wrap(this.x.write(c.object), PREC.atom);
		switch (name) {
			case 'get':
				return atom(`${this.support.call('DictGet')}(${d}, ${a(0)})`);
			case 'has':
				return atom(`${d}.Exists(${a(0)})`);
			case 'delete':
				return atom(`${this.support.call('DictDelete')}(${d}, ${a(0)})`);
			case 'keys':
				return atom(`${d}.Keys`);
			case 'values':
				return atom(kind === 'set' ? `${d}.Keys` : `${d}.Items`);
			case 'entries':
				return atom(`${this.support.call(kind === 'set' ? 'SetEntries' : 'Entries')}(${d})`);
			default:
				return null;
		}
	}

	/** `m.set(k, v)` as a value: the Map, which is read from a variable, since it is named twice. */
	private changed(e: B.CallExpression, c: B.MemberExpression): Out {
		let d = this.x.text(c.object);
		let object = c.object as B.Expression;
		this.x.before(() => {
			const type = this.x.kindOf(object);
			if (!this.x.isVariable(object, d)) {
				const held = this.x.temp('held', type);
				this.x.st.emit(`Set ${held} = ${d}`);
				d = held;
			}
			// (`m.set(1, 2).set(3, 4)`: what the first of them needs is written by now.)
			object = this.x.alias(d, type);
			const made = { ...e, callee: { ...c, object } } as B.CallExpression;
			for (const l of this.callStatement(made) ?? []) this.x.st.emit(l);
		});
		return atom(d);
	}

	callStatement(e: B.CallExpression): string[] | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const kind = this.dictOf(c.object);
		if (!kind || kind === 'record') return null;
		const args = e.arguments as B.Expression[];
		const d = wrap(this.x.write(c.object), PREC.atom);
		switch (c.property.name) {
			case 'set': {
				const key = this.x.text(args[0] as B.Expression);
				const v = args[1] ?? ({ type: 'Identifier', name: 'undefined' } as B.Identifier);
				return [this.x.store(`${d}(${key})`, v, this.x.text(v))];
			}
			case 'add':
				return [`${d}(${this.x.text(args[0] as B.Expression)}) = Empty`];
			case 'clear':
				return [`${d}.RemoveAll`];
			case 'delete':
				return [`${this.support.call('DictDelete')} ${d}, ${this.x.text(args[0] as B.Expression)}`];
			default:
				return null;
		}
	}

	resultType(e: B.CallExpression): VbaType | null {
		const c = e.callee;
		if (c.type !== 'MemberExpression' || c.computed || c.property.type !== 'Identifier')
			return null;
		const name = c.property.name;
		if (c.object.type === 'Identifier' && c.object.name === 'Object') {
			const [of] = e.arguments;
			const from = of && this.x.ctx.handwritten ? this.x.kindOf(of) : null;
			if (name === 'keys') return listType();
			if (name === 'values') return listType((from?.dict && valuesOf(from)) || VARIANT);
			if (name === 'entries')
				return from?.dict ? listType(tupleType([typeNamed('String'), valuesOf(from)])) : listType();
			if (name === 'assign') {
				if (from?.callable) return this.x.ctx.program.statics.of(e);
				const cls = of && ownerOf(this.x, of);
				return cls
					? { ...typeNamed(cls.name), object: true }
					: from?.dict
						? from
						: dictType('record');
			}
			return null;
		}
		const type = this.x.kindOf(c.object);
		const kind = type?.dict;
		if (!kind || !type) return null;
		if (name === 'has' || name === 'delete' || name === 'hasOwnProperty') return BOOLEAN;
		const item = type.shape?.item?.() ?? null;
		const key = type.shape?.key?.() ?? null;
		if (name === 'get' && kind === 'map') return maybe(item);
		if (name === 'keys') return listType(key ?? VARIANT);
		if (name === 'values') return listType((kind === 'set' ? key : item) ?? VARIANT);
		if (name === 'entries') return listType(tupleType(kind === 'set' ? [key, key] : [key, item]));
		if (name === 'set' || name === 'add') return type;
		return null;
	}
}
