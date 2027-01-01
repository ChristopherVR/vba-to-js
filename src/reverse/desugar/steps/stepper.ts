// The class of a generator: its parameters and locals are fields, and `moveNext` runs from the
// state it stopped in to the next `yield`. The generator itself becomes a function that makes an
// object of it.
import type * as B from '@babel/types';
import { NameAllocator } from '../../names-alloc';
import type { HandFile } from '../files';
import { find, giveBack, id, member, run, self, store, typed } from '../rewrite';
import { patternNames, type Binding } from './bindings';
import { capturesOf, changes, mayBeList } from './captures';
import { code, expression } from './code';
import type { Consumers } from './consumers';
import { usesThis } from './decide';
import { replaceThis } from './hand-iterators';
import { optionalMembers } from './helpers';
import type { MachineSite } from './flow';
import { Machine } from './machine';
import { caughtMessage, Renaming } from './renaming';
import { ownNodes, type GeneratorNode, type Model, type Source } from './model';
import { ANY, isAny, typeRef } from './types';

const TYPES = {
	any: ANY,
	number: { type: 'TSNumberKeyword' } as B.TSType,
	string: { type: 'TSStringKeyword' } as B.TSType,
	list: { type: 'TSArrayType', elementType: ANY } as B.TSType,
};

const functionType = (t: B.TSType): boolean =>
	t.type === 'TSFunctionType' ||
	(t.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		t.typeName.name === 'Function');

export class Stepper {
	private readonly fields: { name: string; type: B.TSType }[] = [];
	private readonly renamed = new Map<Binding, string>();
	private readonly file: HandFile;
	private readonly f: GeneratorNode;
	private readonly own: NameAllocator;

	constructor(
		private readonly model: Model,
		private readonly consumers: Consumers,
		private readonly source: Source,
	) {
		this.file = source.file;
		this.f = source.node as GeneratorNode;
		// A field hides the procedure of its name, so a name that is not the generator's own stays free.
		const scope = model.scope(this.file);
		const others = new Set<string>(Object.values(model.names));
		for (const n of find(this.f, (x): x is B.Identifier => x.type === 'Identifier')) {
			const b = scope.of(n);
			if (b ? !b.fn : scope.free.has(n.name)) others.add(n.name);
		}
		this.own = new NameAllocator([...others, 'errorMessage', 'errorNumber']);
	}

	private refuse(at: B.Node, message: string): void {
		const loc = at.loc ?? (at as { from?: B.SourceLocation }).from ?? this.f.loc;
		const place = { line: loc?.start.line ?? 1, column: (loc?.start.column ?? 0) + 1 };
		const start = { ...place, offset: loc?.start.index ?? 0 };
		this.file.bag.error('subset', message, { start, end: start });
	}

	/** A name the class has not. No local that the writer of a procedure makes up may hide it. */
	private fresh(base: string): string {
		const name = this.own.fresh(base);
		this.model.project.names.reserve(name);
		return name;
	}

	private field(name: string, type: B.TSType): string {
		this.fields.push({ name, type });
		return name;
	}

	private take(b: Binding): string {
		let name = this.renamed.get(b);
		if (name === undefined) {
			name = this.fresh(b.name);
			this.renamed.set(b, name);
			this.field(name, this.model.types.variable(this.file, b));
		}
		return name;
	}

	/** Writes the class, and leaves the generator as the function that makes its object. */
	write(): B.ClassDeclaration {
		const { model, file, f, source } = this;
		const { names, needs } = model;
		const scope = model.scope(file);
		const item = model.itemType(f);
		const result = needs.has('result');
		const args: B.Expression[] = [];
		for (const n of ownNodes(f, (x): x is B.Identifier => x.type === 'Identifier'))
			if (n.name === 'arguments' && scope.free.has(n.name) && !scope.of(n))
				this.refuse(n, 'arguments has no VBA form in a generator: declare the parameters');
		const given: { name: string; type: B.TSType }[] = [];
		const pass = (name: string, type: B.TSType, value: B.Expression): void => {
			given.push({ name, type });
			args.push(value);
		};

		// What the call gives: the object it is made on, the variables around it, its arguments.
		let owner: string | null = null;
		if (usesThis(f.body)) {
			owner = this.fresh('owner');
			const type = source.owner?.id ? typeRef(source.owner.id.name) : ANY;
			this.field(owner, type);
			pass(owner, type, self());
		}
		for (const b of capturesOf(model, file, f).values) {
			const name = this.take(b);
			pass(name, this.typeOfField(name), id(b.name));
		}
		const first: B.Statement[] = [];
		f.params = f.params.map((p, i) => {
			const own =
				p.type === 'AssignmentPattern' ? p.left : p.type === 'RestElement' ? p.argument : p;
			if (own.type === 'Identifier') {
				const b = scope.of(own);
				const name = b ? this.take(b) : own.name;
				pass(name, this.typeOfField(name), id(own.name));
				return p;
			}
			// `function* f({ a, b })`: the object is given, and taken apart by the first step.
			const whole = this.fresh(`given${i + 1}`);
			this.field(whole, ANY);
			pass(whole, ANY, id(whole));
			first.push(run(store(own as B.LVal, member(self(), whole))));
			for (const n of patternNames(own)) {
				const b = scope.of(n);
				if (b) this.take(b);
			}
			return p.type === 'AssignmentPattern'
				? ({ ...p, left: id(whole) } as B.AssignmentPattern)
				: (id(whole) as B.Identifier);
		}) as GeneratorNode['params'];
		for (const g of given) if (functionType(g.type)) g.type = ANY;

		const internal = (base: string): string => this.fresh(base);
		const fields = {
			...{ state: internal('state'), handler: internal('handler'), failure: internal('failure') },
			...{ closing: internal('closing'), failing: internal('failing') },
			returned: internal('returned'),
		};
		// What an array is, the types say of `this.rows`, not of `this.owner.rows`.
		const lists = new Set<B.Node>(
			find(f.body, (n): n is B.ForOfStatement => n.type === 'ForOfStatement')
				.map((n) => n.right)
				.filter((e) => model.types.of(file, e).type === 'TSArrayType'),
		);
		if (owner !== null) {
			const at = owner;
			replaceThis(f.body, () => member(self(), at));
		}
		const site: MachineSite = {
			...{ names, fields, result, sends: needs.has('sent') },
			...{ fails: needs.has('fail'), finishes: needs.has('finish') },
			delegate: (y) => this.consumers.delegates.get(y),
			field: (base, type) => this.field(this.fresh(base), TYPES[type]),
			hoist: (ids) => {
				for (const n of ids) {
					const b = scope.of(n);
					if (b) this.take(b);
				}
			},
			caught: (clause, name) => caughtMessage(scope, clause, name),
			isList: (e) =>
				lists.has(e) ||
				e.type === 'ArrayExpression' ||
				(e.type === 'CallExpression' &&
					e.callee.type === 'MemberExpression' &&
					e.callee.object.type === 'Identifier' &&
					e.callee.object.name === 'Object') ||
				model.types.of(file, e).type === 'TSArrayType',
			fixed: (e) => {
				if (e.type !== 'Identifier') return false;
				const b = scope.of(e);
				return !b || !changes(b);
			},
			live: (e) => {
				if (e.type === 'Identifier') return site.fixed(e);
				if (e.type !== 'MemberExpression' || e.computed) return false;
				const key = e.property.type === 'Identifier' ? e.property.name : '';
				return (
					key !== '' &&
					!model.assigned.has(model.memberKey(e.object, key)) &&
					isPath(e.object, site.fixed)
				);
			},
			refuse: (at, message) => this.refuse(at, message),
			keepsErrors: model.keepsErrors,
			mayBeList: (e) => lists.has(e) || mayBeList(model.types.of(file, e)),
		};
		const machine = new Machine(site);
		machine.start.body.push(...first);
		machine.build(f.body);
		const at = internal('at');
		const { cases, loops } = machine.states.render({
			...{ blocks: machine.blocks, start: machine.start, at, result, guarded: machine.guarded },
			fields: { ...fields, current: names.current, sent: names.sent },
			clearsSent: machine.usesSent,
		});
		const body = this.moveNext(cases, loops, machine, fields, at);
		new Renaming(model.project, scope, f, this.renamed, (at, m) => this.refuse(at, m)).write(body);

		const { closers, catchers } = machine;
		const plain = needs.has('result') || needs.has('takeNext') || isAny(item);
		const text: string[] = [
			`public $current: ${plain ? 'any' : '$item'};`,
			needs.has('sent') ? 'public $sent: any;' : '',
			'private $state: number = 0;',
			machine.guarded
				? `private $handler: number = 0; private $failure: ${model.keepsErrors ? 'any' : "string = ''"};`
				: '',
			closers.length ? 'private $closing: boolean = false;' : '',
			catchers.length ? 'private $failing: boolean = false;' : '',
			needs.has('result') ? 'public $returned: any;' : '',
			`$moveNext(): boolean { $body }`,
		];
		const stopped = (list: typeof closers, then: string): string => {
			const cases = list.filter((b) => b.state >= 0).map((b) => `case ${b.state}:`);
			return cases.length ? `switch (this.$state) { ${cases.join(' ')} ${then} }` : '';
		};
		if (needs.has('finish'))
			text.push(
				`$finish(): boolean {
					${stopped(closers, 'this.$closing = true; return this.$moveNext();')}
					this.$state = -1;
					${result ? 'this.$current = this.$returned;' : ''}
					return false;
				}`,
			);
		if (needs.has('fail'))
			text.push(
				`$fail(message: ${model.keepsErrors ? 'any' : 'string'}): boolean {
					${stopped(catchers, 'this.$failure = message; this.$failing = true; return this.$moveNext();')}
					this.$state = -1;
					throw ${model.keepsErrors ? 'message' : 'new Error(message)'};
				}`,
			);
		text.push(optionalMembers(model).replaceAll('this.returned', 'this.$returned'));
		const [cls] = code(`class $className { ${text.join('\n')} }`, {
			...{ ...names, ...fields, className: source.className, item, body },
		}) as [B.ClassDeclaration];
		const members = [...this.members(given), ...cls.body.body];
		cls.body.body = [
			...members.filter((m) => m.type === 'ClassProperty'),
			...members.filter((m) => m.type !== 'ClassProperty'),
		];
		(cls as { from?: unknown }).from = f.loc;
		const made = expression('new $className()', { className: source.className }) as B.NewExpression;
		made.arguments = args;
		f.body = { type: 'BlockStatement', body: [giveBack(made)], directives: [] } as never;
		f.generator = false;
		f.async = false;
		f.returnType = typed(typeRef(source.className));
		return cls;
	}

	private typeOfField = (name: string): B.TSType =>
		this.fields.find((x) => x.name === name)?.type ?? ANY;

	/** The fields, and the constructor that takes what the call gives. */
	private members(given: readonly { name: string; type: B.TSType }[]): B.ClassBody['body'] {
		const names = new NameAllocator([
			...this.fields.map((x) => x.name),
			...Object.values(this.model.names),
		]);
		const params = given.map((g) => ({ ...g, param: names.fresh(`${g.name}Given`) }));
		const [made] = code(`class C { ${params.length ? 'constructor() { $setup }' : ''} }`, {
			setup: params.map((g) => run(store(member(self(), g.name), id(g.param)))),
		}) as [B.ClassDeclaration];
		const [constructor] = made.body.body as [B.ClassMethod | undefined];
		if (constructor)
			constructor.params = params.map(
				(g) => ({ ...id(g.param), typeAnnotation: typed(g.type) }) as B.Identifier,
			);
		return [
			...this.fields.flatMap(({ name, type }) => {
				const list = type.type === 'TSArrayType' ? '= []' : '';
				const [c] = code(`class C { private $name: $type ${list}; }`, { name, type }) as [
					B.ClassDeclaration,
				];
				return c.body.body;
			}),
			...made.body.body,
		];
	}

	/** Runs the states until one gives a value, or ends. */
	private moveNext(
		cases: B.Statement,
		loops: boolean,
		machine: Machine,
		fields: { state: string; handler: string; failure: string },
		at: string,
	): B.Statement[] {
		const holes = { ...fields, at, cases: [cases] };
		// While it runs, and when it fails, there is no state to go on from.
		const start = 'let $at: number = this.$state; this.$state = -1;';
		if (machine.guarded)
			return code(
				`${start}
				while (true) {
					try { $cases } catch (error) {
						if (this.$handler === 0) throw error;
						this.$failure = ${this.model.keepsErrors ? 'error' : '(error as Error).message'};
						$at = this.$handler;
					}
				}`,
				holes,
			);
		return code(
			loops ? `${start} while (true) { $cases }` : `${start.replace('let', 'const')} $cases`,
			holes,
		);
	}
}

/** `this`, `owner.box` or a variable that keeps its value. */
const isPath = (e: B.Node, fixed: (e: B.Expression) => boolean): boolean =>
	e.type === 'ThisExpression' ||
	(e.type === 'Identifier' && fixed(e)) ||
	(e.type === 'MemberExpression' && !e.computed && isPath(e.object, fixed));
