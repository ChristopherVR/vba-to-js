// What the calls of a program pass: the most arguments of one, and where `undefined` may be among
// them, in a variable or as the result of a call (`f(ages.get('ann'))`): the parameter then takes its
// default, as it does when the argument is left out.
import type * as B from '@babel/types';
import { visitAll } from '../function-shape';

const MAYBE = /^(?:find|findLast|pop|shift|get|at)$/;

const hasUndefined = (t: B.Node | null | undefined): boolean =>
	t?.type === 'TSUndefinedKeyword' || (t?.type === 'TSUnionType' && t.types.some(hasUndefined));

const annotation = (n: { typeAnnotation?: B.Node | null }): B.Node | null | undefined =>
	n.typeAnnotation?.type === 'TSTypeAnnotation' ? n.typeAnnotation.typeAnnotation : null;

/** The name of a function that something holds, or of the place that holds it. */
const nameOf = (n: B.Node | null | undefined): string | null =>
	n?.type === 'Identifier' ? n.name : n?.type === 'StringLiteral' ? n.value : null;

const isFunction = (n: B.Node | null | undefined): boolean =>
	/^(?:ArrowFunction|Function)Expression$/.test(n?.type ?? '');

/** The fewest arguments of a call, in plain JavaScript, of what may be a function in a variable. */
function fewestGiven(files: readonly B.Node[]): number {
	// Functions that are called by their own name take what is left out by themselves.
	const own = new Set<string>();
	const held = new Set<string>();
	visitAll(files, (n) => {
		if (n.type === 'FunctionDeclaration' && n.id) own.add(n.id.name);
		if (n.type === 'VariableDeclarator') {
			const name = nameOf(n.id);
			if (name) (isFunction(n.init) ? own : held).add(name);
		}
		if (n.type === 'ObjectProperty' && !n.computed) held.add(nameOf(n.key) ?? '');
		if (n.type === 'AssignmentExpression')
			held.add(nameOf(n.left.type === 'MemberExpression' ? n.left.property : n.left) ?? '');
		if (/Function|Method/.test(n.type))
			for (const p of (n as B.Function).params ?? []) held.add(nameOf(p) ?? '');
	});
	let fewest = Infinity;
	visitAll(files, (n) => {
		if (n.type !== 'CallExpression') return;
		const { callee } = n;
		const name = nameOf(callee.type === 'MemberExpression' ? callee.property : callee);
		const isOwn = callee.type === 'Identifier' && own.has(callee.name) && !held.has(callee.name);
		const isOther = name !== null && !held.has(name) && callee.type !== 'Identifier';
		if (isOwn || isOther || n.arguments.some((a) => a.type === 'SpreadElement')) return;
		fewest = Math.min(fewest, n.arguments.length);
	});
	return fewest;
}

export class CallArguments {
	/** The most arguments a call has. */
	most = 0;
	/** Names of variables and members that can be undefined. */
	private readonly maybe = new Set<string>();
	/** `name:place` of the arguments that can be undefined. */
	private readonly undefinedAt = new Set<string>();

	/** The first place at which a function type lets a call leave an argument out. */
	private leftOut = Infinity;
	/** The fewest arguments that plain JavaScript calls a function value with. */
	readonly fewest: number;

	/** `untyped`: the files of plain JavaScript, where only the calls say what they leave out. */
	constructor(files: Iterable<B.Node>, untyped: Iterable<B.Node> = []) {
		const all = [...files];
		this.fewest = fewestGiven([...untyped]);
		visitAll(all, (n) => {
			if (n.type === 'TSFunctionType') {
				const at = n.parameters.findIndex((p) => p.type === 'RestElement' || !!p.optional);
				if (at >= 0) this.leftOut = Math.min(this.leftOut, at);
			}
			if (n.type === 'Identifier' && (n.optional || hasUndefined(annotation(n))))
				this.maybe.add(n.name);
			else if (
				(n.type === 'TSPropertySignature' || n.type === 'ClassProperty') &&
				n.key.type === 'Identifier' &&
				(n.optional || hasUndefined(annotation(n)))
			)
				this.maybe.add(n.key.name);
			else if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && this.can(n.init))
				this.maybe.add(n.id.name);
		});
		visitAll(all, (n) => {
			if (n.type !== 'CallExpression' && n.type !== 'NewExpression') return;
			if (n.type === 'CallExpression') this.most = Math.max(this.most, n.arguments.length);
			const { callee } = n;
			const name =
				callee.type === 'Identifier'
					? n.type === 'NewExpression'
						? `new ${callee.name}`
						: callee.name
					: callee.type === 'MemberExpression' && callee.property.type === 'Identifier'
						? callee.property.name
						: callee.type === 'Super'
							? 'super'
							: null;
			n.arguments.forEach((a, i) => {
				if (name !== null && a.type !== 'Identifier' ? this.can(a) : this.isMaybe(a))
					this.undefinedAt.add(`${name}:${i}`);
			});
		});
	}

	/** Whether a call of a function value may have no argument at a place. */
	mayBeLeftOut(place: number): boolean {
		return place >= this.leftOut;
	}

	/** Whether a call of a name can give `undefined`, written in another way, for a parameter. */
	mayBeUndefined(name: string, place: number): boolean {
		const isBase = name.startsWith('new ') && this.undefinedAt.has(`super:${place}`);
		return isBase || this.undefinedAt.has(`${name}:${place}`);
	}

	private isMaybe(e: B.Node): boolean {
		return e.type === 'Identifier' && this.maybe.has(e.name);
	}

	private can(e: B.Node | null | undefined): boolean {
		switch (e?.type) {
			case 'Identifier':
				return e.name === 'undefined' || this.maybe.has(e.name);
			case 'OptionalCallExpression':
			case 'OptionalMemberExpression':
				return true;
			case 'ConditionalExpression':
				return this.can(e.consequent) || this.can(e.alternate);
			case 'LogicalExpression':
				return this.can(e.right) || (e.operator === '&&' && this.can(e.left));
			case 'MemberExpression':
				return e.property.type === 'Identifier' && !e.computed && this.maybe.has(e.property.name);
			case 'CallExpression':
				return (
					e.callee.type === 'MemberExpression' &&
					e.callee.property.type === 'Identifier' &&
					MAYBE.test(e.callee.property.name)
				);
			default:
				return false;
		}
	}
}
