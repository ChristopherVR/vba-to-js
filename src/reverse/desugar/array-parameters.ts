// Array parameters that are given another array. VBA passes arrays ByRef, so `l = [0]` would replace
// the caller's array. From the first such statement on, the function works with a variable of its
// own. While that may still be the caller's array (`if (fresh) l = [0];`), a flag tells, and what
// changes the array stores it back:
//
//   let l2 = l; let ownL = false;
//   if (fresh) { l2 = [0]; ownL = true; }
//   l2[0] = 5; if (!ownL) l = l2;
//
// An array parameter with a default that the function changes gets its default in the same way.
import type * as B from '@babel/types';
import { stored } from '../array-changes';
import { bodyOf, type FunctionLike } from '../function-shape';
import { identifiersIn } from '../names-alloc';
import { analyseCaptures } from '../substitutes/capture';
import { annotationOf, ANY } from './annotations';
import { results } from './array-results';
import { ChangedParameters, named } from './changed-parameters';
import { FlaggedArray, isNullish, nothing, notUndefined, NotWritten, when } from './flagged-array';
import type { HandFile, Project } from './files';
import {
	block,
	copyOf,
	find,
	id,
	isFunction,
	rewrite,
	run,
	store,
	variable,
	type Made,
} from './rewrite';

const isAny = (n: B.Node): n is B.Node => !!n;

const arrayOfAny = (): B.TSType => ({ type: 'TSArrayType', elementType: ANY }) as B.TSType;

class ArrayParameter {
	/** The uses of the parameter, in the function and in those inside it. */
	private readonly uses = new Set<B.Node>();
	/** The functions inside that are not written in place. */
	private readonly closures: readonly B.Node[];
	private readonly body: B.Statement[];
	private readonly isIt = (n: B.Node): boolean => this.uses.has(n);

	constructor(
		private readonly project: Project,
		private readonly changed: ChangedParameters,
		private readonly fn: FunctionLike,
		private readonly param: B.Identifier,
		/** The names the pass has made. */
		private readonly made: Set<string>,
	) {
		if (fn.body.type !== 'BlockStatement') fn.body = block(bodyOf(fn));
		this.body = fn.body.body;
		const a = analyseCaptures(fn, new Map());
		const binding = a.declared.get(param);
		for (const [use, to] of a.references) if (to === binding) this.uses.add(use);
		this.closures = a.functions.filter((f) => f !== fn);
	}

	private assigns = (root: B.Node | null | undefined): B.Node[] =>
		find(root, isAny).filter((n) => stored(n).some(this.isIt));

	private mentions = (root: B.Node | null | undefined): boolean =>
		find(root, isAny).some(this.isIt);

	/** Whether a statement always gives the parameter an array that is not the one it has. */
	private replaces(s: B.Statement): B.Expression | null {
		if (s.type !== 'ExpressionStatement' || s.expression.type !== 'AssignmentExpression')
			return null;
		const { operator, left, right } = s.expression;
		if (operator !== '=' || !this.isIt(left) || results(right).some(this.isIt)) return null;
		if (this.assigns(right).length) return null;
		return this.closures.some((c) => find(right, isAny).includes(c) && this.mentions(c))
			? null
			: right;
	}

	private rename(root: readonly B.Node[], name: string): void {
		rewrite({ type: 'File', root } as unknown as B.Node, (n) => {
			if (n.type === 'ObjectProperty' && n.shorthand && this.isIt(n.value as B.Node)) {
				n.shorthand = false;
				if (n.key === n.value) n.key = id((n.key as B.Identifier).name);
			}
			if (this.isIt(n)) (n as unknown as B.Identifier).name = name;
		});
	}

	/** A name for a variable of the function, which another function may have as well. */
	private fresh(base: string): string {
		const { names } = this.project;
		const inside = identifiersIn(this.fn);
		for (let n = 1; ; n++) {
			const name = n === 1 ? base : `${base}${n}`;
			const key = name.toLowerCase();
			if (inside.has(key) || (names.has(name) && !this.made.has(key))) continue;
			if (!names.has(name)) names.fresh(name);
			this.made.add(key);
			return name;
		}
	}

	/** `let l2 = l`: where it may be null, which is an object in VBA, by a test. */
	private taken(name: string, type: B.TSType): B.Statement[] {
		const from = (): B.Expression => id(this.param.name);
		if (!this.changed.isNullable(type)) return [variable('let', name, from(), copyOf(type))];
		const set = (value: B.Expression): B.Statement => run(store(id(name), value));
		return [
			variable('let', name, null, copyOf(type)),
			when(isNullish(from(), '!='), [set(from())], when(notUndefined(from()), [set(nothing())])),
		];
	}

	/** Rewrites the function; whether there was something to rewrite. */
	apply(): boolean {
		const { body, param } = this;
		const first = body.findIndex((s) => this.assigns(s).length);
		if (first < 0) return false;
		// A closure made before that sees the variable of the function, whatever is stored in it.
		const early = body.some(
			(s, i) =>
				(i < first || s.type === 'FunctionDeclaration') &&
				this.closures.some((c) => find(s, isAny).includes(c) && this.mentions(c)),
		);
		const start = early ? 0 : first;
		const rest = body.slice(start);
		const changes = this.changed.in(rest, this.isIt);
		const type = annotationOf(param) ?? arrayOfAny();
		const name = this.fresh(param.name);
		const at = body[first] as B.Statement;
		const value = early ? null : this.replaces(at);
		if (value) {
			this.rename(rest.slice(1), name);
			body[first] = Object.assign(variable('let', name, value, copyOf(type)), { loc: at.loc });
			return true;
		}
		// What the array is until a statement of the body gives it another one for good.
		const last = rest.findIndex((s) => this.replaces(s));
		const region = last < 0 ? rest : rest.slice(0, last);
		const inRegion = new Set(
			[...region, ...rest.filter((s) => s.type === 'FunctionDeclaration')].flatMap((s) =>
				find(s, isAny),
			),
		);
		const shared = changes.filter((n) => inRegion.has(n));
		const setup: B.Statement[] = this.taken(name, type);
		if (shared.length) {
			if (this.closures.some((c) => find(c, isAny).some((n) => shared.includes(n))))
				throw new NotWritten('a closure changes it');
			const flag = this.fresh(`own${param.name.charAt(0).toUpperCase()}${param.name.slice(1)}`);
			this.rename(rest, name);
			const until = last < 0 ? rest : rest.slice(0, last + 1);
			const flagged = new FlaggedArray(this.project, {
				name,
				flag,
				param: param.name,
				type,
				isIt: this.isIt,
				changes: new Set(changes),
				assigns: this.assigns,
			}).list(until, last >= 0);
			setup.push(
				variable('let', flag, { type: 'BooleanLiteral', value: false } as B.BooleanLiteral),
			);
			body.splice(start, until.length, ...setup, ...flagged);
			return true;
		}
		this.rename(rest, name);
		body.splice(start, 0, ...setup);
		return true;
	}
}

/** `(l: number[] = [])` as `(l?: number[])` with the default as a statement. */
function plainDefault(fn: FunctionLike, at: number): B.Identifier | null {
	const p = fn.params[at];
	if (p?.type !== 'AssignmentPattern' || p.left.type !== 'Identifier') return null;
	const { left, right } = p;
	left.optional = true;
	if (!annotationOf(left))
		left.typeAnnotation = { type: 'TSTypeAnnotation', typeAnnotation: arrayOfAny() } as never;
	fn.params[at] = left;
	if (fn.body.type !== 'BlockStatement') fn.body = block(bodyOf(fn));
	fn.body.body.unshift({
		type: 'ExpressionStatement',
		expression: store(id(left.name), right, '??='),
	} as B.ExpressionStatement);
	return left;
}

export function arrayParameters(project: Project): void {
	const changed = new ChangedParameters(project);
	const made = new Set<string>();
	const all = project.files.flatMap((file) =>
		(find(file.program, isFunction) as FunctionLike[])
			.filter((fn) => fn.body)
			.map((fn) => ({ file, fn })),
	);
	// What each one changes, before anything is rewritten.
	for (const { fn } of all)
		fn.params.forEach((p, i) => {
			const own = changed.changed(fn, i) ? (named(p) as Made | null) : null;
			if (own) own.changed = true;
		});
	for (const { file, fn } of all)
		fn.params.forEach((_, i) => one(project, changed, made, file, fn, i));
}

function one(
	project: Project,
	changed: ChangedParameters,
	made: Set<string>,
	file: HandFile,
	fn: FunctionLike,
	at: number,
): void {
	const p = fn.params[at] as B.Node;
	const own = named(p);
	if (!own || !changed.holdsArray(p)) return;
	const param = changed.changed(fn, at) ? (plainDefault(fn, at) ?? own) : own;
	const isStored = (n: B.Node): boolean =>
		stored(n).some((x) => x.type === 'Identifier' && x.name === param.name);
	if (!find(fn.body, isAny).some(isStored)) return;
	try {
		if (new ArrayParameter(project, changed, fn, param, made).apply())
			project.note(
				file,
				param,
				'VBA passes an array ByRef: a parameter that gets another array is kept in a variable, so that the caller keeps its own',
			);
	} catch (e) {
		if (!(e instanceof NotWritten)) throw e;
		project.refuse(
			file,
			param,
			`The array parameter ${param.name} gets another array, and ${e.message}, which VBA cannot tell apart from the caller's array: use a new variable for the other array`,
		);
	}
}
