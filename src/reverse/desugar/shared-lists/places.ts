// Follows every value of the hand-written files from where it is made to where it is kept, without
// the order of things: what goes from one place to another makes one cell of them (cell.ts).
import type * as B from '@babel/types';
import { plain } from '../../array-changes';
import { annotationOf } from '../annotations';
import type { Project } from '../files';
import { find, isFunction } from '../rewrite';
import { supportName } from '../support-call';
import { Cell } from './cell';
import { libraryCall, READS } from './library';
import { Maps } from './maps';
import { CHANGES, isListMethod, making, method, pairs } from './methods';
import { fieldName, Patterns } from './patterns';

type Call = B.CallExpression | B.OptionalCallExpression | B.NewExpression;
type Member = B.MemberExpression | B.OptionalMemberExpression;

/** Methods that give a text. */
const TEXTS =
	/^(?:trim|trimStart|trimEnd|toUpperCase|toLowerCase|charAt|substring|substr|replace|replaceAll|padStart|padEnd|repeat|toString|toFixed)$/;

/** Functions that give a basic value. */
const TO_BASIC = /^(?:Number|String|Boolean|BigInt|parseInt|parseFloat|isNaN|isFinite)$/;

/** Methods that only texts have. */
const ONLY_TEXTS =
	/^(?:trim|trimStart|trimEnd|toUpperCase|toLowerCase|charAt|charCodeAt|codePointAt|substring|substr|replace|replaceAll|padStart|padEnd|repeat|startsWith|endsWith|split|match|search|localeCompare)$/;

/** What `JSON.parse(JSON.stringify(value))` copies. */
function jsonOf(args: readonly B.Node[]): B.Expression | null {
	const text = args.length === 1 && args[0] ? plain(args[0]) : null;
	if (text?.type !== 'CallExpression' || text.arguments.length !== 1) return null;
	const { callee } = text;
	if (callee.type !== 'MemberExpression' || fieldName(callee.property) !== 'stringify') return null;
	const isJson = callee.object.type === 'Identifier' && callee.object.name === 'JSON';
	return isJson ? (text.arguments[0] as B.Expression) : null;
}

export class Places extends Patterns {
	private readonly known = new Map<B.Node, Cell>();
	/** Objects, and what they have in a field that is asked for by its name. */
	private readonly named: [Cell, Cell][] = [];
	private readonly classes = new Map<string, B.ClassDeclaration>();
	/** The tests with `===` or `indexOf`, and what they tell apart. */
	readonly compared = new Map<B.Node, readonly Cell[]>();
	/** The copies made by way of a text, and what they are of. */
	readonly copies = new Map<B.Node, B.Expression>();

	private readonly maps: Maps;

	constructor(project: Project) {
		super(project);
		this.maps = new Maps(project, (e) => this.binding(e));
		const programs = project.files.map((f) => f.program);
		for (const p of programs)
			for (const c of find(p, (n): n is B.ClassDeclaration => n.type === 'ClassDeclaration'))
				if (c.id) this.classes.set(c.id.name, c);
		for (const p of programs) for (const n of find(p, (_): _ is B.Node => true)) this.node(n);
		this.records();
	}

	/** `{ p: [] }` that is asked for `o[key]`: each of its fields is an item of it. */
	private records(): void {
		const isRecord = ({ root }: Cell): boolean => root.isObject && root.isRecord;
		for (let left = this.named, found = true; found;) {
			const now = left.filter(([o]) => isRecord(o));
			left = left.filter((x) => !now.includes(x));
			found = now.length > 0;
			for (const [o, field] of now) o.item.join(field);
		}
	}

	/** Whether an expression is a variable that the program asks for what only texts have. */
	isText(node: B.Node): boolean {
		const e = plain(node);
		const uses = (e.type === 'Identifier' && this.binding(e)?.uses) || [];
		return uses.some(
			({ parent: p, id: use }) =>
				p.type === 'MemberExpression' &&
				p.object === use &&
				ONLY_TEXTS.test(fieldName(p.property, p.computed) ?? ''),
		);
	}

	/** Whether the program, or this pass, says the type of a variable where it is declared. */
	isTyped(e: B.Identifier): boolean {
		const from = this.binding(e)?.node;
		const own = from?.type === 'VariableDeclarator' ? from.id : from;
		return !!annotationOf(own?.type === 'AssignmentPattern' ? own.left : own);
	}

	/** The cell of what an expression gives. */
	of(node: B.Node): Cell {
		const e = plain(node);
		const known = this.known.get(e);
		if (known) return known.root;
		// (A recursive value finds this one.)
		const own = new Cell();
		this.known.set(e, own);
		return own.join(this.value(e));
	}

	/** What walking a value gives: the items of a list, the pairs of a Map. */
	private items(e: B.Node): Cell {
		return this.walked(e).item;
	}

	private walked(e: B.Node): Cell {
		const cell = this.of(e);
		return this.maps.is(e) ? pairs(cell.item) : cell;
	}

	/** Statements and declarations; what an expression is comes with `of`. */
	private node(n: B.Node): void {
		if (isFunction(n)) this.func(n);
		switch (n.type) {
			case 'VariableDeclarator':
				if (n.init) this.pattern(n.id, this.of(n.init));
				else if (this.loops.has(n)) this.pattern(n.id, this.items(this.loops.get(n) as B.Node));
				return;
			case 'ForOfStatement':
				if (n.left.type !== 'VariableDeclaration') this.pattern(n.left, this.items(n.right));
				return;
			case 'ClassProperty':
			case 'ClassPrivateProperty':
				if (n.value) this.keyed(n.key, (n as B.ClassProperty).computed).join(this.of(n.value));
				return;
			case 'ClassMethod':
			case 'ClassPrivateMethod':
			case 'ObjectMethod':
				this.member(n);
				return;
			case 'AssignmentExpression':
			case 'CallExpression':
			case 'OptionalCallExpression':
			case 'NewExpression':
			case 'ObjectExpression':
			case 'ConditionalExpression':
			case 'LogicalExpression':
			case 'ArrayExpression':
				this.of(n);
				return;
			case 'BinaryExpression':
				if (/^[!=]==?$/.test(n.operator)) this.compared.set(n, [this.of(n.left), this.of(n.right)]);
				return;
			case 'UpdateExpression':
				this.stored(n.argument, n);
				return;
			case 'UnaryExpression':
				if (n.operator === 'delete') this.stored(n.argument, n);
		}
	}

	private keyed(key: B.Node, computed: boolean | null | undefined): Cell {
		const name = fieldName(key, computed);
		return name === null ? new Cell() : this.field(name, key);
	}

	/** A method is the function that a field of its name has; a getter gives the field. */
	private member(n: B.ClassMethod | B.ClassPrivateMethod | B.ObjectMethod): void {
		const cell = this.keyed(n.key, (n as B.ClassMethod).computed);
		if (n.kind === 'constructor') return;
		if (n.kind === 'get') cell.join(this.function(n).result);
		else if (n.kind === 'set') cell.join(this.function(n).parameter(0));
		else cell.join(this.function(n));
	}

	/** The cell of a function: what it is given and gives. */
	function(f: B.Node): Cell {
		const known = this.known.get(f) ?? new Cell();
		this.known.set(f, known);
		return known.root;
	}

	private func(f: B.Function): void {
		const cell = this.function(f);
		if ('id' in f && f.id) this.variable(f.id)?.join(cell);
		f.params.forEach((p, i) => {
			if (p.type !== 'RestElement') this.pattern(p, cell.parameter(i));
			// TypeScript makes the array of a rest parameter.
			else {
				const rest = new Cell().keep();
				rest.item.join(cell.parameters(i));
				this.pattern(p.argument, rest);
			}
		});
		for (const r of this.results(f)) {
			const given = this.of(r);
			// (Each `yield` gives an item, and `return` nothing that is walked.)
			if (!f.generator) cell.result.join(given);
		}
		if (!f.generator) return;
		cell.result.keep();
		for (const y of find(
			f.body,
			(n): n is B.YieldExpression => n.type === 'YieldExpression' && !!n.argument,
			(n) => !isFunction(n),
		)) {
			const given = this.of(y.argument as B.Expression);
			cell.result.item.join(y.delegate ? given.item : given);
		}
	}

	private value(e: B.Node): Cell {
		switch (e.type) {
			case 'Identifier':
				return this.variable(e) ?? new Cell();
			case 'FunctionExpression':
			case 'ArrowFunctionExpression':
				return this.function(e);
			case 'ArrayExpression': {
				const made = making(e);
				for (const x of e.elements)
					if (x) made.item.join(x.type === 'SpreadElement' ? this.items(x.argument) : this.of(x));
				return made;
			}
			case 'ObjectExpression':
				return this.object(e);
			case 'MemberExpression':
			case 'OptionalMemberExpression':
				return this.memberOf(e);
			case 'ConditionalExpression':
				return this.of(e.consequent).join(this.of(e.alternate));
			case 'LogicalExpression':
				return this.of(e.left).join(this.of(e.right));
			case 'SequenceExpression':
				return this.of(e.expressions.at(-1) as B.Expression);
			case 'AwaitExpression':
				return this.of(e.argument);
			case 'AssignmentExpression': {
				const right = this.of(e.right);
				if (/^(?:=|\?\?=|\|\|=|&&=)$/.test(e.operator)) this.pattern(e.left, right);
				this.stored(e.left, e);
				return right;
			}
			case 'NewExpression':
			case 'CallExpression':
			case 'OptionalCallExpression':
				return this.call(e);
			case 'StringLiteral':
			case 'NumericLiteral':
			case 'BooleanLiteral':
			case 'TemplateLiteral':
			case 'BinaryExpression':
				return new Cell().mix();
			default:
				return new Cell();
		}
	}

	private object(e: B.ObjectExpression): Cell {
		const made = new Cell();
		made.isObject = true;
		for (const p of e.properties) {
			if (p.type === 'SpreadElement') made.item.join(this.of(p.argument).item);
			else if (p.type === 'ObjectProperty') {
				const value = this.of(p.value);
				const name = fieldName(p.key, p.computed);
				if (name !== null) this.named.push([made, this.field(name).join(value)]);
				else made.item.join(value);
			} else if (p.kind === 'method') {
				const name = fieldName(p.key, p.computed);
				if (name !== null) this.named.push([made, this.field(name).join(this.function(p))]);
				else made.item.join(this.function(p));
			}
		}
		return made;
	}

	private memberOf(e: Member): Cell {
		const { property } = e;
		if (!e.computed) {
			const field = this.field(fieldName(property) ?? '', property);
			this.named.push([this.of(e.object), field]);
			return field;
		}
		if (property.type !== 'NumericLiteral') this.of(e.object).isRecord = true;
		const item = this.of(e.object).item;
		// `row['name']` is `row.name`.
		return property.type === 'StringLiteral' ? item.join(this.field(property.value)) : item;
	}

	private call(e: Call): Cell {
		const callee = plain(e.callee);
		// `handler.call(to, list)`: the function, and the last argument, with the object it is given.
		if (/^(?:With|Given)This$/.test(supportName(e) ?? '')) return this.of(e.arguments[0] as B.Node);
		const nodes = e.arguments as B.Node[];
		const args = nodes.map((a) => this.of(a.type === 'SpreadElement' ? a.argument : a));
		const spread = nodes.map((a) => a.type === 'SpreadElement');
		if (e.type === 'NewExpression') return this.created(e, callee, args);
		const isMember =
			callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression';
		if (!isMember) {
			if (callee.type === 'Super' || callee.type === 'Import') return new Cell();
			const isOwn = callee.type !== 'Identifier' || this.binding(callee);
			if (isOwn) return this.invoke(this.of(callee), args, spread);
			// A copy has lists where the value has them.
			if ((callee as B.Identifier).name === 'structuredClone' && args[0]) return args[0];
			if ((callee as B.Identifier).name === 'Array')
				return making(e, args.length > 1 ? args[0] : undefined);
			if (!READS.test((callee as B.Identifier).name)) for (const a of args) a.keep(true);
			return TO_BASIC.test((callee as B.Identifier).name) ? new Cell().mix() : new Cell();
		}
		const name = fieldName(callee.property, callee.computed);
		const on = plain(callee.object);
		const known = on.type === 'Identifier' && !this.binding(on) ? on.name : null;
		if (known === 'Array' && nodes[0] && nodes[0].type !== 'SpreadElement' && name === 'from')
			args[0] = this.walked(nodes[0]);
		if (known === 'JSON' && name === 'parse') {
			const from = jsonOf(nodes);
			if (from) {
				this.copies.set(e, from);
				return this.of(from);
			}
		}
		if (known) return libraryCall(e, `${known}.${name}`, args);
		if (name === null) return this.invoke(this.of(callee), args, spread);
		const at = this.privates.get(callee.property);
		const isDeclared = !!at || this.fields.has(name) || this.methods.has(name);
		if (!isDeclared && TEXTS.test(name)) return new Cell().mix();
		const own =
			isDeclared || !isListMethod(name)
				? this.invoke(this.field(name, callee.property), args, spread)
				: null;
		if (!isListMethod(name)) return own ?? new Cell();
		const list = this.of(on);
		const [first] = args;
		if (first && /^(?:last)?(?:indexOf|IndexOf|includes)$/.test(name))
			this.compared.set(e, [list.item]);
		const given = method(name, { node: e, on: list, args, spread });
		// `Array(3).fill(0)` is one new array.
		if (/^(?:sort|reverse|fill)$/.test(name) && list.root.made.delete(on)) list.root.made.add(e);
		if (CHANGES.test(name)) this.changes.set(e, { array: on, cell: list });
		return own ? given.join(own) : given;
	}

	private invoke(f: Cell, args: readonly Cell[], spread: readonly boolean[]): Cell {
		for (const [i, a] of args.entries()) {
			if (spread.slice(0, i + 1).includes(true)) f.parameters(i).join(spread[i] ? a.item : a);
			else f.parameter(i).join(a);
		}
		return f.result;
	}

	private created(e: B.NewExpression, callee: B.Node, args: readonly Cell[]): Cell {
		const name = callee.type === 'Identifier' ? callee.name : '';
		let c = this.classes.get(name);
		for (; c && !this.constructorOf(c); c = this.baseOf(c));
		const f = c && this.constructorOf(c);
		if (f) args.forEach((a, i) => this.function(f).parameter(i).join(a));
		if (this.classes.has(name)) return new Cell();
		if (name === 'Array') return making(e);
		const made = new Cell();
		const [first] = args;
		const [from] = e.arguments;
		if (name === 'Map' && from && this.maps.is(from)) made.item.join(this.of(from).item);
		else if (first && /^(?:Weak)?Map$/.test(name)) made.item.join(first.item.item);
		else if (first && /^(?:Weak)?Set$/.test(name)) made.item.join(first.item);
		else if (name === 'Promise') return first?.parameter(0).parameter(0) ?? made;
		else for (const a of args) a.keep(true);
		return made;
	}

	private constructorOf(c: B.ClassDeclaration): B.ClassMethod | undefined {
		return c.body.body.find(
			(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
		);
	}

	private baseOf(c: B.ClassDeclaration): B.ClassDeclaration | undefined {
		return c.superClass?.type === 'Identifier' ? this.classes.get(c.superClass.name) : undefined;
	}
}
