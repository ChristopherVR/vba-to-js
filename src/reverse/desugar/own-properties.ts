// Properties that a constructor defines on the object it makes:
//
//   Object.defineProperty(this, 'balance', { get: function () { return balance; } });
//
// is a getter of the class. One that reads the variables of the constructor calls a function that
// the object keeps, `this.readBalance = function () { return balance; }`. A constant is a field.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { NameAllocator } from '../names-alloc';
import { isMember, memberName, nameOf } from './constructor-bodies';
import type { HandFile } from './files';
import { memberOf } from './prototype-mixins';
import { find, id, isFunction, keyName, member, run, self, store } from './rewrite';
import { statement } from './steps/code';
import { patternNames } from './steps/bindings';

type Class = B.ClassDeclaration | B.ClassExpression;
type Described = { name: string; how: B.ObjectExpression };
type Accessor = B.FunctionExpression | B.ObjectMethod | B.ArrowFunctionExpression;

const KNOWN = /^(?:get|set|value|writable|enumerable|configurable)$/;
const LISTS = /^(?:keys|entries|values|assign|getOwnPropertyNames)$/;

/** Whether a program goes through the fields of objects, which tells what is enumerable. */
function listsFields(files: readonly HandFile[], withJson: boolean): boolean {
	const lists = (n: B.Node): boolean => {
		if (n.type === 'ForInStatement') return true;
		if (n.type === 'ObjectExpression') return n.properties.some((p) => p.type === 'SpreadElement');
		if (!isMember(n)) return false;
		const of = nameOf(n.object);
		return (of === 'Object' && LISTS.test(memberName(n) ?? '')) || (withJson && of === 'JSON');
	};
	return files.some((f) => find(f.program, (n): n is B.Node => lists(n)).length > 0);
}

/** Whether something else than its definition stores into a property. */
const isStored = (files: readonly HandFile[], name: string): boolean =>
	files.some(
		(f) =>
			find(f.program, (n): n is B.Node => {
				const to =
					n.type === 'AssignmentExpression'
						? n.left
						: n.type === 'UpdateExpression'
							? n.argument
							: null;
				return !!to && isMember(to) && memberName(to) === name;
			}).length > 0,
	);

class OwnProperties {
	private readonly made: B.ClassBody['body'] = [];
	/** The names that the constructor declares, which its class does not see. */
	private readonly locals: ReadonlySet<string>;
	private readonly selves: ReadonlySet<string>;

	constructor(
		private readonly files: readonly HandFile[],
		private readonly names: NameAllocator,
		private readonly cls: Class,
		private readonly init: B.ClassMethod,
	) {
		const locals = new Set(init.params.flatMap((p) => patternNames(p)).map((n) => n.name));
		const selves = new Set<string>();
		const isHere = (n: B.Node): boolean => !isFunction(n);
		for (const n of find(init.body, (_): _ is B.Node => true, isHere)) {
			if (n.type === 'FunctionDeclaration' && n.id) locals.add(n.id.name);
			if (n.type !== 'VariableDeclarator') continue;
			for (const x of patternNames(n.id)) locals.add(x.name);
			const own = nameOf(n.id);
			if (own && n.init?.type === 'ThisExpression') selves.add(own);
		}
		this.locals = locals;
		this.selves = selves;
	}

	run(): void {
		const { body } = this.init.body;
		this.init.body.body = body.flatMap((s) => {
			const all = this.described(s);
			const made = all?.map((p) => this.property(p));
			if (!made?.every((m) => !!m)) return [s];
			return made.flatMap((m) => {
				this.made.push(...m.members);
				return m.statements;
			});
		});
		this.cls.body.body.push(...this.made);
	}

	private isSelf(e: B.Node | undefined): boolean {
		return e?.type === 'ThisExpression' || this.selves.has(nameOf(e) ?? '');
	}

	/** What `Object.defineProperty(this, name, how)` or `defineProperties` says. */
	private described(s: B.Statement): Described[] | null {
		const e = s.type === 'ExpressionStatement' ? plain(s.expression) : null;
		if (e?.type !== 'CallExpression' || !isMember(e.callee)) return null;
		const called = nameOf(e.callee.object) === 'Object' ? memberName(e.callee) : null;
		const [of, a, b] = e.arguments;
		if (!this.isSelf(of)) return null;
		if (called === 'defineProperty')
			return a?.type === 'StringLiteral' && b?.type === 'ObjectExpression'
				? [{ name: a.value, how: b }]
				: null;
		if (called !== 'defineProperties' || a?.type !== 'ObjectExpression') return null;
		const all = a.properties.map((p) => {
			const name = p.type === 'ObjectProperty' ? keyName(p) : null;
			const how = p.type === 'ObjectProperty' ? plain(p.value) : null;
			return name && how?.type === 'ObjectExpression' ? { name, how } : null;
		});
		return all.every((x) => !!x) ? all : null;
	}

	private property({ name, how }: Described): {
		members: B.ClassBody['body'];
		statements: B.Statement[];
	} | null {
		const parts = new Map<string, B.Node>();
		for (const p of how.properties) {
			const key = p.type === 'SpreadElement' ? null : keyName(p);
			if (!key || !KNOWN.test(key)) return null;
			parts.set(key, p.type === 'ObjectProperty' ? plain(p.value) : p);
		}
		if (!/^[A-Za-z_$][\w$]*$/.test(name)) return null;
		const isTrue = (key: string): boolean => {
			const value = parts.get(key);
			return value?.type === 'BooleanLiteral' && value.value;
		};
		const value = parts.get('value');
		if (value) {
			if (!isTrue('enumerable') && listsFields(this.files, true)) return null;
			if (!isTrue('writable') && isStored(this.files, name)) return null;
			return {
				members: [],
				statements: [run(store(member(self(), name), value as B.Expression))],
			};
		}
		if (isTrue('enumerable') && listsFields(this.files, true)) return null;
		const members: B.ClassBody['body'] = [];
		const statements: B.Statement[] = [];
		for (const kind of ['get', 'set'] as const) {
			const f = parts.get(kind);
			if (!f) continue;
			if (!isAccessor(f)) return null;
			if (!this.isOpen(f)) {
				members.push(memberOf(name, { ...f, type: 'ObjectMethod', kind } as B.ObjectMethod, false));
				continue;
			}
			if (listsFields(this.files, false)) return null;
			const big = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
			const kept = this.names.fresh(`${kind === 'get' ? 'read' : 'write'}${big}`);
			const made = f.type === 'ObjectMethod' ? { ...f, type: 'FunctionExpression', id: null } : f;
			statements.push(run(store(member(self(), kept), made as B.Expression)));
			members.push(passing(kind, name, kept));
		}
		return members.length ? { members, statements } : null;
	}

	/** Whether a function reads what only the constructor has. */
	private isOpen(f: Accessor): boolean {
		if (f.type === 'ArrowFunctionExpression') return true;
		return (
			find(f, (n): n is B.Identifier => n.type === 'Identifier' && this.locals.has(n.name)).length >
			0
		);
	}
}

const isAccessor = (f: B.Node): f is Accessor =>
	isFunction(f) && f.type !== 'FunctionDeclaration' && !f.async && !f.generator;

/** `get balance() { return this.readBalance(); }`. */
function passing(kind: 'get' | 'set', name: string, kept: string): B.ClassMethod {
	const text =
		kind === 'get'
			? `class X { get ${name}() { return this.${kept}(); } }`
			: `class X { set ${name}(value) { this.${kept}(value); } }`;
	const made = statement(text) as B.ClassDeclaration;
	return { ...(made.body.body[0] as B.ClassMethod), key: id(name) };
}

export function ownProperties(files: readonly HandFile[], names: NameAllocator): void {
	const isClass = (n: B.Node): n is Class => /^Class(?:Declaration|Expression)$/.test(n.type);
	for (const { program } of files)
		for (const cls of find(program, isClass)) {
			const init = cls.body.body.find(
				(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
			);
			if (init) new OwnProperties(files, names, cls, init).run();
		}
}
