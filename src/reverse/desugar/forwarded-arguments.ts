// `function Model() { this.init.apply(this, arguments); }`: a constructor that hands all it is given
// to a method of the object, as bases for other classes do. What the method takes is known, in the
// class or in one that extends it, so the constructor takes the same.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import { isMember, memberName, nameOf } from './constructor-bodies';
import type { ClassPlace, Project } from './files';
import { block, find, id, isFunction, keyName, rewrite } from './rewrite';

const isArguments = (n: B.Node | null | undefined): n is B.Identifier => nameOf(n) === 'arguments';

const isOwn = (n: B.Node): boolean => !isFunction(n) || n.type === 'ArrowFunctionExpression';

const constructorOf = ({ node }: ClassPlace): B.ClassMethod | undefined =>
	node.body.body.find(
		(m): m is B.ClassMethod => m.type === 'ClassMethod' && m.kind === 'constructor',
	);

const methodOf = ({ node }: ClassPlace, name: string): B.ClassMethod | undefined =>
	node.body.body.find(
		(m): m is B.ClassMethod =>
			m.type === 'ClassMethod' && m.kind === 'method' && !m.static && keyName(m) === name,
	);

/** `init` of `this.init.apply(this, arguments)` and `this.init(...arguments)`; `super` of a base's; `()` of a function
 * that is written there. */
function handsOn(n: B.Node): string | null {
	if (n.type !== 'CallExpression') return null;
	const [first, second, more] = n.arguments;
	const isSpread = first?.type === 'SpreadElement' && isArguments(first.argument) && !second;
	if (n.callee.type === 'Super') return isSpread ? 'super' : null;
	if (!isMember(n.callee)) return null;
	if (isSpread) return n.callee.object.type === 'ThisExpression' ? memberName(n.callee) : null;
	const f = n.callee.object;
	const isApply = memberName(n.callee) === 'apply' && first?.type === 'ThisExpression';
	if (!isApply || more || !isArguments(second)) return null;
	if (isFunction(plain(f))) return '()';
	if (!isMember(f)) return null;
	return f.object.type === 'ThisExpression' ? memberName(f) : null;
}

/** The names that parameters have; null for a pattern or a rest parameter. */
function namesOf(params: readonly B.Node[]): string[] | null {
	const names = params.map((p) => nameOf(p.type === 'AssignmentPattern' ? p.left : p));
	return names.every((n) => n !== null) ? (names as string[]) : null;
}

class Forwarding {
	private readonly byName: ReadonlyMap<string, ClassPlace>;
	private readonly below = new Map<ClassPlace, ClassPlace[]>();

	constructor(
		private readonly project: Project,
		private readonly classes: readonly ClassPlace[],
	) {
		this.byName = new Map(classes.map((c) => [c.name, c]));
		for (const c of classes) {
			const base = this.baseOf(c);
			if (base) this.below.set(base, [...(this.below.get(base) ?? []), c]);
		}
	}

	apply(): void {
		const done = new Set<ClassPlace>();
		const visit = (c: ClassPlace, depth: number): void => {
			if (done.has(c) || depth > 100) return;
			done.add(c);
			const base = this.baseOf(c);
			if (base) visit(base, depth + 1);
			this.class(c);
		};
		for (const c of this.classes) visit(c, 0);
	}

	private baseOf({ node }: ClassPlace): ClassPlace | undefined {
		return this.byName.get(nameOf(node.superClass) ?? '');
	}

	private above(c: ClassPlace): ClassPlace[] {
		const out: ClassPlace[] = [];
		for (let b = this.baseOf(c); b && !out.includes(b); b = this.baseOf(b)) out.push(b);
		return out;
	}

	/** The constructor that `super()` of a class runs. */
	private made(c: ClassPlace): B.ClassMethod | undefined {
		return this.above(c)
			.map(constructorOf)
			.find((m) => !!m);
	}

	private family(c: ClassPlace, depth = 0): ClassPlace[] {
		if (depth > 100) return [];
		return [c, ...(this.below.get(c) ?? []).flatMap((b) => this.family(b, depth + 1))];
	}

	private class(c: ClassPlace): void {
		const made = constructorOf(c);
		if (!made) return;
		const uses = find(made.body, isArguments, isOwn);
		const calls = find(made.body, (n): n is B.CallExpression => handsOn(n) !== null, isOwn);
		if (!calls.length || uses.length !== calls.length) return;
		for (const call of calls) {
			const to = handsOn(call) as string;
			if (to === '()') this.toFunction(made, call);
			else if (to === 'super') this.toBase(c, made, call);
			else this.toMethod(c, made, call, to);
		}
		// (What a later one takes is for that one alone: the base has no parameter for it.)
		const last = calls.find((n) => n.callee.type === 'Super');
		const takes = this.made(c)?.params.length;
		if (last && takes !== undefined) last.arguments.splice(takes);
	}

	private toBase(c: ClassPlace, made: B.ClassMethod, call: B.CallExpression): void {
		const base = this.baseOf(c);
		if (!base) return;
		const [first, next] = made.body.body;
		const isAll =
			first?.type === 'ExpressionStatement' && plain(first.expression) === call && !next;
		// (Without a constructor of its own, a class has the one of its base.)
		if (isAll && !made.params.length) {
			c.node.body.body = c.node.body.body.filter((m) => m !== made);
			return;
		}
		const taken = this.take(made, this.made(c)?.params ?? []);
		if (taken) call.arguments = taken;
	}

	/** `((x) => { this.x = x; }).apply(this, arguments)` */
	private toFunction(made: B.ClassMethod, call: B.CallExpression): void {
		const f = plain((call.callee as B.MemberExpression).object) as B.FunctionExpression;
		if (f.type !== ('ArrowFunctionExpression' as string)) return;
		const taken = this.take(made, f.params);
		if (!taken) return;
		call.callee = f;
		call.arguments = taken.slice(0, f.params.length);
	}

	private toMethod(c: ClassPlace, made: B.ClassMethod, call: B.CallExpression, name: string): void {
		const all = [...this.family(c), ...this.above(c)];
		const found = all.flatMap((x) => methodOf(x, name) ?? []);
		const isPlain = found.every(
			(m) => namesOf(m.params) && !find(m.body, isArguments, isOwn).length,
		);
		if (!found.length || !isPlain) return;
		const most = found.reduce((a, b) => (b.params.length > a.params.length ? b : a)).params;
		const taken = this.take(made, most);
		if (!taken) return;
		// Each of them can be given what the one with the most parameters takes.
		for (const m of found)
			for (const p of (namesOf(most) ?? []).slice(m.params.length))
				m.params.push({ ...id(this.freeIn(m, p)), optional: true } as B.Identifier);
		call.callee = { ...(call.callee as B.MemberExpression) };
		const callee = call.callee as B.MemberExpression;
		if (memberName(callee) === 'apply' && isMember(callee.object)) call.callee = callee.object;
		call.arguments = taken;
		if (!methodOf(c, name) && !this.above(c).some((b) => methodOf(b, name)))
			c.node.body.body.push(empty(name, namesOf(most) ?? []));
		// `if (this.init) this.init(...)`: every object has it now.
		rewrite(made.body, (n) => {
			if (n.type !== 'IfStatement' || n.alternate || !isMember(n.test)) return undefined;
			const isIt = n.test.object.type === 'ThisExpression' && memberName(n.test) === name;
			return isIt && find(n.consequent, (x): x is B.Node => x === call).length
				? n.consequent
				: undefined;
		});
	}

	private freeIn(m: B.ClassMethod, name: string): string {
		const isTaken = find(m, (n): n is B.Identifier => n.type === 'Identifier').some(
			(n) => n.name.toLowerCase() === name.toLowerCase(),
		);
		return isTaken ? this.project.names.fresh(name) : name;
	}

	/** Gives a constructor the parameters of another procedure, and what it hands on then. */
	private take(made: B.ClassMethod, params: readonly B.Node[]): B.Identifier[] | null {
		const own = namesOf(made.params);
		const all = namesOf(params);
		if (!own || !all) return null;
		const more = all.slice(own.length).map((n) => this.freeIn(made, n));
		made.params.push(...more.map((n) => ({ ...id(n), optional: true }) as B.Identifier));
		return [...own, ...more].map((n) => id(n));
	}
}

const empty = (name: string, params: readonly string[]): B.ClassMethod =>
	({
		...{ type: 'ClassMethod', kind: 'method', key: id(name), static: false, computed: false },
		params: params.map((p) => ({ ...id(p), optional: true })),
		body: block([]),
	}) as unknown as B.ClassMethod;

export function forwardedArguments(project: Project): void {
	const isUsing = project.files.some(({ program }) => find(program, isArguments).length > 0);
	if (isUsing) new Forwarding(project, project.classes()).apply();
}
