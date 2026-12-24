// `accessor count = 0`: a private variable with a `get` and a `set`, which is what the word stands
// for. A decorator of one gives back an object of `get`, `set` and `init`, which replace them.
import type * as B from '@babel/types';
import { annotationOf, valueType } from './annotations';
import { bareOf } from './constant-folding';
import { NoForm, type Specialised } from './decorator-function';
import { initialValue } from './initial-value';
import type { ClassPlace, Project } from './files';
import { Replacement, type OriginalPart } from './replacement';
import { block, copyOf, giveBack, id, keyName, member, run, self, store, typed } from './rewrite';

type Accessor = B.ClassAccessorProperty;

export class AccessorFields {
	constructor(
		private readonly project: Project,
		private readonly place: ClassPlace,
	) {}

	/** Writes the accessor fields that no decorator is on. */
	undecorated(): void {
		for (const m of [...this.place.node.body.body])
			if (m.type === 'ClassAccessorProperty' && !m.decorators?.length && keyName(m) !== null)
				this.split(m);
	}

	/** The variable, the getter and the setter, in the place of the field. */
	private split(m: Accessor): Parts {
		const key = keyName(m);
		if (key === null) throw new NoForm(m, 'the name of the field is not known: give it a name');
		const name = this.project.names.fresh(`${key}Stored`);
		const t = this.typeOf(m);
		const type = t ? { typeAnnotation: typed(copyOf(t)) } : {};
		const common = { static: !!m.static, computed: false };
		const field = {
			...common,
			type: 'ClassProperty',
			key: id(name),
			value: m.value ?? null,
			accessibility: 'private',
			...type,
		} as unknown as B.ClassProperty;
		const accessor = (kind: 'get' | 'set', params: B.Node[], s: B.Statement): B.ClassMethod =>
			({
				...common,
				type: 'ClassMethod',
				kind,
				key: { ...m.key },
				accessibility: m.accessibility,
				params,
				body: block([s]),
				loc: m.loc,
				...(kind === 'get' && t && { returnType: typed(copyOf(t)) }),
			}) as unknown as B.ClassMethod;
		const value = this.project.names.fresh('given');
		const place = (): B.MemberExpression => member(self(), name);
		const get = accessor('get', [], giveBack(place()));
		const set = accessor('set', [{ ...id(value), ...type }], run(store(place(), id(value))));
		const { body } = this.place.node.body;
		body.splice(body.indexOf(m), 1, field, get, set);
		return { field, get, set };
	}

	private typeOf(m: Accessor): B.TSType | null {
		return annotationOf(m) ?? valueType(m.value, this.project);
	}

	/** What a decorator gives back takes the place of the accessors. */
	decorate(m: Accessor, from: Specialised, at: B.Decorator): void {
		const known = MADE.get(m);
		const now = known ?? this.split(m);
		MADE.set(m, now);
		if (!from.gives) return;
		const o = bareOf(from.gives);
		if (o.type !== 'ObjectExpression')
			throw new NoForm(
				at,
				'what it gives back is not written there as { get, set, init }: write it in the return',
			);
		const of = known ? this.kept(now, m) : this.stored(now);
		for (const p of o.properties) {
			const name = p.type === 'SpreadElement' ? null : keyName(p);
			const f = p.type === 'ObjectProperty' ? bareOf(p.value) : p;
			if (
				(f.type !== 'ObjectMethod' &&
					f.type !== 'FunctionExpression' &&
					f.type !== 'ArrowFunctionExpression') ||
				(name !== 'get' && name !== 'set' && name !== 'init')
			)
				throw new NoForm(
					at,
					'it gives back more than get, set and init as functions: write each of them there',
				);
			if (name === 'init') {
				now.field.value = initialValue(
					this.project,
					this.place,
					now.field,
					f as B.ObjectMethod,
					keyName(m) ?? 'field',
				);
				continue;
			}
			const accessor = now[name];
			const original = { of, params: accessor.params, returns: this.typeOf(m) };
			const written = new Replacement(this.project.names, from, f, original, at).write();
			accessor.params = name === 'get' ? [] : written.params;
			accessor.body = written.body;
		}
	}

	/** `target.get` and `target.set` of the only decorator: the variable. */
	private stored(now: Parts): (part: string) => OriginalPart {
		const name = keyName(now.field) as string;
		return (part) => ({ name, as: 'variable', isVoid: part === 'set' });
	}

	/** Those of one more decorator: the accessors as the others left them, as methods. */
	private kept(now: Parts, m: Accessor): (part: string) => OriginalPart {
		const before = { get: { ...now.get }, set: { ...now.set } };
		const made = new Map<string, string>();
		return (part) => {
			const kind = part === 'set' ? 'set' : 'get';
			let name = made.get(kind);
			if (!name) {
				name = this.project.names.fresh(`${keyName(m)}${kind === 'get' ? 'Read' : 'Write'}`);
				made.set(kind, name);
				this.place.node.body.body.push({
					...before[kind],
					kind: 'method',
					key: id(name),
					accessibility: 'private',
				} as B.ClassMethod);
			}
			return { name, as: 'method', isVoid: kind === 'set' };
		};
	}
}

interface Parts {
	readonly field: B.ClassProperty;
	readonly get: B.ClassMethod;
	readonly set: B.ClassMethod;
}

/** The parts of the accessors a decorator is on. */
const MADE = new WeakMap<Accessor, Parts>();
