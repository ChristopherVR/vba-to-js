// Function values and closures (see lambda-site.ts for the dispatcher and capture.ts for the
// analysis). For the procedure being written, `LambdaWriter`:
// - writes a function expression as a function value, its body hoisted into a procedure of the
//   module, and a call through a function value as `f.Apply(...)`;
// - keeps each captured variable in its environment (environments.ts);
// - writes a nested function declaration as a function value made where its scope starts (as
//   TypeScript hoists it), unless it is the translator's GoSub subroutine.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { functionKind, resultTypeOf } from '../procedure-spec';
import { NameAllocator } from '../names-alloc';
import { isObject } from '../object-arguments';
import { vbaIdentifier } from '../own-names';
import type { StatementWriter } from '../statements';
import { atom, stringOut, type Out } from '../syntax';
import { arrayElement, CALLABLE, type VbaType } from '../types';
import { bare } from './bare';
import type { CaptureAnalysis } from './capture';
import { Environments } from './environments';
import { patternIds } from './capture';
import { immediateFunction } from './inline-callbacks';
import { LambdaSite, type LambdaProcedure } from '../lambda-site';
import { declaredFunction, type FunctionLike } from '../function-shape';
import { parametersOf, type Parameters } from '../value-functions';

/** What every object has, besides its own items. */
const OBJECT_METHODS: ReadonlySet<string> = new Set([
	...['hasOwnProperty', 'toString', 'valueOf', 'toLocaleString', 'isPrototypeOf'],
	'propertyIsEnumerable',
]);

const isFunctionNode = (
	n: B.Node,
): n is B.ArrowFunctionExpression | B.FunctionExpression | B.FunctionDeclaration =>
	n.type === 'ArrowFunctionExpression' ||
	n.type === 'FunctionExpression' ||
	n.type === 'FunctionDeclaration';

export class LambdaWriter {
	/** The environments of the procedure being written. */
	readonly env: Environments;
	/** Module function names written as callees (not values). */
	private readonly callees = new WeakSet<B.Node>();
	/** Nested function declarations already made into values. */
	private made = new Set<B.Node>();

	constructor(private readonly x: ExpressionWriter) {
		this.env = new Environments(x, () => this.site);
	}

	/** Remembers what was made; the function given back forgets what was since. */
	mark(): () => void {
		const made = new Set(this.made);
		const env = this.env.mark();
		return () => {
			this.made = made;
			env();
		};
	}

	private get analysis(): CaptureAnalysis | null {
		return this.env.analysis;
	}

	private get ctx() {
		return this.x.ctx;
	}

	private get site(): LambdaSite {
		this.ctx.lambdas ??= new LambdaSite(this.ctx);
		return this.ctx.lambdas;
	}

	/** Before the defaults of a procedure: how it reaches the variables it shares. */
	procedureOpens(node: FunctionLike): void {
		const hoisted = this.ctx.lambdas?.hoisted.get(node);
		if (hoisted || needsAnalysis(node))
			this.env.begin(node, this.site.analysis(node), hoisted?.envParam ?? null);
	}

	/** At the start of a procedure's body: its environment, captured parameters, nested functions. */
	procedureStart(node: FunctionLike, st: StatementWriter): void {
		if (!this.ctx.lambdas?.hoisted.has(node) && !needsAnalysis(node)) return;
		this.env.startOwner(
			node,
			st,
			node.params.flatMap((p) => patternIds(p)),
		);
		if (node.body.type === 'BlockStatement')
			for (const s of node.body.body)
				if (s.type === 'FunctionDeclaration' && this.isValueFunction(s))
					this.makeLocalFunction(s, st);
	}

	/** The type of a variable that a closure shares with the function around it. */
	capturedType(e: B.Identifier): VbaType | null {
		return this.analysis?.references.get(e)?.type ?? null;
	}

	/** Whether a name is a variable that a closure shares, of whatever type. */
	isCaptured(e: B.Identifier): boolean {
		return !!this.analysis?.references.has(e);
	}

	/** An identifier that is a captured variable (its field) or a module function used as a value. */
	functionValue(e: B.Identifier): Out | null {
		const b = this.analysis?.references.get(e);
		if (b) {
			const p = this.env.path(b);
			return p ? atom(p) : null;
		}
		if (this.callees.has(e) || this.x.proc.lookup(e.name)) return null;
		return this.moduleFunctionValue(e);
	}

	/** `apply(double)`: a function of the module (or another) as a value. */
	private moduleFunctionValue(e: B.Identifier): Out | null {
		const fn = this.moduleFunction(e.name);
		if (!fn) return null;
		const target = this.ctx.imported.get(e.name);
		const name = target ? vbaIdentifier(target.name) : this.x.name(e.name);
		const home = this.ctx.program.files.find(
			(m) => m.file === this.ctx.info.file && m.kind !== 'class',
		);
		const procedure = `${target?.module ?? home?.name ?? this.ctx.info.name}.${name}`;
		this.ctx.substitute(e, 'A function used as a value is an object whose Apply method calls it');
		const id = this.site.namedTarget(e.name, procedure, fn.params, fn.returns);
		// The same function is the same object everywhere: `list.filter((g) => g !== f)`.
		const { support } = this.ctx.generated;
		return atom(
			`${support.call('NamedFunction')}(New ${this.site.className}, ${id}, ${stringOut(procedure).text})`,
		);
	}

	/** A top-level function of this module (or an imported one) by name. */
	private moduleFunction(name: string): { params: Parameters; returns: boolean } | null {
		for (const s of this.ctx.info.source.program?.body ?? []) {
			const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
			if (d.type === 'FunctionDeclaration' && d.id?.name === name)
				return {
					params: this.parametersOf(d),
					returns: functionKind(d, this.ctx) === 'Function',
				};
		}
		const from = this.ctx.imported.get(name);
		if (from) {
			const t = this.ctx.functionType(name);
			const fn = declaredFunction(
				this.ctx.program.modules.get(from.module.toLowerCase())?.source.program?.body ?? [],
				from.name,
			);
			const params = fn ? this.parametersOf(fn) : { count: 3, rest: false, changed: [], maybe: [] };
			// A function that does not say what it gives has no type here, and may give something.
			const returns = fn ? functionKind(fn, this.ctx) === 'Function' : t !== null;
			if (t !== undefined) return { params, returns };
		}
		return null;
	}

	private parametersOf(fn: FunctionLike): Parameters {
		const { program, info } = this.x.ctx;
		const isPlain = !!info.source.program && program.untyped.has(info.source.program);
		const found = parametersOf(fn, isPlain ? program.functions.given.fewest : Infinity);
		const objects = found.maybe.filter((i) => isObject(this.x, fn.params[i]));
		return objects.length ? { ...found, objects } : found;
	}

	/** A module function passed as a callback (`xs.map(Double)`): called by name in the loop. */
	moduleCallee(
		e: B.Identifier,
	): { text: string; params: number; objects?: readonly number[] } | null {
		if (this.x.proc.lookup(e.name) || this.analysis?.references.get(e)) return null;
		const fn = this.moduleFunction(e.name);
		// (Every argument goes into a rest parameter: the dispatcher makes the array.)
		if (!fn || fn.params.rest) return null;
		const { count, objects = [] } = fn.params;
		return { text: this.x.name(e.name), params: count, objects };
	}

	/** Whether a name is a function of the module, which a value of it would be a function value. */
	isFunctionName(name: string): boolean {
		if (this.x.proc.lookup(name)) return false;
		return this.moduleFunction(name) !== null;
	}

	/** `TsSupport.MakeFunction(New ModFn, id, env[, Me])`. */
	private make(id: number, env: string): string {
		const cls = this.site.className;
		const self = this.ctx.isClass ? ', Me' : '';
		return `${this.ctx.generated.support.call('MakeFunction')}(New ${cls}, ${id}, ${env}${self})`;
	}

	/** A function expression as a value. */
	value(e: B.ArrowFunctionExpression | B.FunctionExpression): Out {
		if (e.generator)
			return this.x.unsupported(
				e,
				'A generator has no VBA form (VBA cannot suspend a procedure) where its body or its place cannot be written as a class: declare it as a function or a method, or return an array of the values',
			);
		const p = this.hoist(e);
		const parent = this.analysis?.parent.get(e) ?? null;
		const env = p.envParam && parent ? (this.env.envText(parent) ?? 'Nothing') : 'Nothing';
		this.ctx.substitute(
			e,
			p.envParam
				? 'A closure is an object whose Apply method runs its body; the variables it shares live in an environment object'
				: 'A function expression is an object whose Apply method runs its body, hoisted into a procedure',
		);
		return atom(this.make(p.id, env));
	}

	/** Hoists a function's body into a procedure of the module (once). */
	private hoist(
		fn: B.ArrowFunctionExpression | B.FunctionExpression | B.FunctionDeclaration,
	): LambdaProcedure {
		const site = this.site;
		const known = site.hoisted.get(fn);
		if (known) return known;
		const a = this.analysis ?? site.analysis(fn);
		const needsEnv = a.needsEnv.has(fn) && !!a.parent.get(fn);
		const envParam = needsEnv ? new NameAllocator([], this.ctx.names).fresh('env') : null;
		const base =
			fn.type === 'FunctionDeclaration' && fn.id
				? fn.id.name
				: (this.declaredName(fn, a) ?? 'Lambda');
		const name = this.ctx.names.fresh(`TsLambda${this.rootName()}${base}`.replace(/_/g, ''));
		const kind = functionKind(fn, this.ctx);
		const procedure = this.ctx.isClass ? `Self.${name}` : `${this.ctx.info.name}.${name}`;
		const id = site.addTarget(procedure, this.parametersOf(fn), kind === 'Function', needsEnv);
		const entry: LambdaProcedure = { name, id, envParam };
		site.hoisted.set(fn, entry);
		const parent = a.parent.get(fn);
		const envClass = needsEnv && parent ? site.envClass(parent, a).name : '';
		this.ctx.pending.push({
			node: fn,
			kind,
			name,
			visibility: this.ctx.isClass ? 'Friend' : 'Public',
			statics: [],
			leading: envParam ? [`ByVal ${envParam} As ${envClass}`] : [],
			resultType: resultTypeOf(fn, this.ctx),
		});
		return entry;
	}

	/** The variable a function expression is stored in, named after it: `const add = ...` is `main_add`. */
	private declaredName(fn: B.Node, a: CaptureAnalysis): string | null {
		const local = a.names.get(fn);
		if (local) return local;
		for (const s of this.ctx.info.source.program?.body ?? []) {
			const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
			if (d.type !== 'VariableDeclaration') continue;
			for (const v of d.declarations)
				if (v.init === fn && v.id.type === 'Identifier') return v.id.name;
		}
		return null;
	}

	/** The function a `const` of the module holds, when it says what it returns. */
	private moduleValue(name: string): B.ArrowFunctionExpression | B.FunctionExpression | null {
		if (this.x.proc.locals.has(name.toLowerCase())) return null;
		for (const s of this.ctx.info.source.program?.body ?? []) {
			const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
			if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue;
			for (const { id, init } of d.declarations)
				if (id.type === 'Identifier' && id.name === name)
					return (init?.type === 'ArrowFunctionExpression' ||
						init?.type === 'FunctionExpression') &&
						init.returnType
						? init
						: null;
		}
		return null;
	}

	/** The name hoisted procedures start with: the procedure they come from. */
	private rootName(): string {
		const own = this.env.fn ? this.ctx.lambdas?.hoisted.get(this.env.fn) : undefined;
		if (own) return own.name.replace(/_[^_]*$/, '');
		return this.x.proc.name.replace(/^Class_/, '');
	}

	/** Whether a nested function declaration is a function value (not a GoSub subroutine). */
	private isValueFunction(f: B.FunctionDeclaration): boolean {
		return !!f.id && !this.x.proc.subroutines.has(f.id.name);
	}

	/** `function helper() {}` inside a procedure: a function value made where its scope starts. */
	localFunction(s: B.FunctionDeclaration): void {
		const st = this.x.st;
		st.lead(s);
		if (!this.made.has(s)) this.makeLocalFunction(s, st);
		this.ctx.comments.reached(s.loc?.end.line ?? 0);
	}

	private makeLocalFunction(s: B.FunctionDeclaration, st: StatementWriter): void {
		if (!s.id) return;
		this.made.add(s);
		const value = this.value(s as unknown as B.FunctionExpression);
		const b = this.analysis?.declared.get(s.id);
		const p = b ? this.env.path(b) : null;
		if (p) {
			st.emit(`Set ${p} = ${value.text}`);
			this.x.proc.bind(s.id.name, { vbaName: p, type: CALLABLE, ref: false });
			return;
		}
		const { name, dim } = this.x.proc.localName(s.id.name, 'Object');
		if (dim) st.emit(`Dim ${name} As Object`);
		st.emit(`Set ${name} = ${value.text}`);
		this.x.proc.bind(s.id.name, { vbaName: name, type: CALLABLE, ref: false });
	}

	/** A call with a substitute: through a function value, or of a function made in place. */
	call(e: B.CallExpression): Out | null {
		const inline = immediateFunction(e);
		if (inline) return this.x.sub.callbacks.immediate(e, inline, true);
		const target = this.invokeTarget(e);
		if (!target) return null;
		const all = this.allArguments(e);
		this.ctx.generated.apply(e.arguments.length);
		return atom(
			all ? `${target}.ApplyAll(${all})` : `${target}.Apply(${this.given(e.arguments)})`,
		);
	}

	/** What Apply gets: `undefined` is Empty there, as what was left out is no value in VBA. */
	private given(args: readonly B.Node[]): string {
		return this.x.calls.args(args, undefined, this.ctx.handwritten);
	}

	/** The same as a statement. */
	callStatement(e: B.CallExpression): string[] | null {
		const inline = immediateFunction(e);
		if (inline) {
			this.x.sub.callbacks.immediate(e, inline, false);
			return [];
		}
		const target = this.invokeTarget(e);
		if (!target) return null;
		const all = this.allArguments(e);
		if (all) return [`${target}.ApplyAll ${all}`];
		this.ctx.generated.apply(e.arguments.length);
		const list = this.given(e.arguments);
		return [`${target}.Apply${list ? ` ${list}` : ''}`];
	}

	/** `f(1, ...xs)`: the arguments as one array, when their number is only known when it runs. */
	private allArguments(e: B.CallExpression): string | null {
		const isOpen = (a: B.Node): boolean =>
			a.type === 'SpreadElement' &&
			(a.argument.type !== 'ArrayExpression' ||
				a.argument.elements.some((i) => i?.type === 'SpreadElement'));
		if (!this.ctx.handwritten || !e.arguments.some(isOpen)) return null;
		this.ctx.generated.support.appliesAll = true;
		this.ctx.substitute(
			e,
			'A spread in a call of a function value: ApplyAll takes the arguments as one array',
		);
		const isList = (a: B.Node): boolean => {
			const t = this.x.kindOf(a.type === 'SpreadElement' ? a.argument : a);
			const own = a.type === 'SpreadElement' ? arrayElement(t) : t;
			return !!(own?.list || own?.array);
		};
		if (e.arguments.some(isList))
			this.ctx.semantics(
				e,
				'An array among the arguments of such a call is a copy in VBA: the caller does not see what the function changes in it',
			);
		const [only] = e.arguments;
		if (e.arguments.length === 1 && only?.type === 'SpreadElement') {
			const t = this.x.kindOf(only.argument);
			if ((t?.list || t?.array) && !t.match) return this.x.text(only.argument);
		}
		const items = { type: 'ArrayExpression', elements: e.arguments, loc: e.loc };
		return this.x.text(items as B.ArrayExpression);
	}

	/** The function value a call goes through (`f` of `f(x)`), or null for an ordinary call. */
	private invokeTarget(e: B.CallExpression): string | null {
		const c = e.callee;
		if (c.type === 'Identifier') {
			if (this.x.proc.subroutines.has(c.name)) return null;
			const b = this.analysis?.references.get(c);
			const v = this.x.proc.lookup(c.name);
			// TypeScript calls a variable only when it holds a function.
			const variant = !v || v.type.name === 'Variant' || v.type.name === 'Object';
			const value =
				b?.callable || v?.type.callable || (this.ctx.handwritten && (b || v) && variant);
			if (value) return this.x.text(c);
			// A function held in a variable of another module.
			if (!b && !v && !this.isFunctionName(c.name) && this.x.kindOf(c)?.callable)
				return this.x.text(c);
			if (!b && !v) this.callees.add(c);
			return null;
		}
		if (c.type === 'MemberExpression' && this.isMethod(c)) return null;
		if (c.type === 'MemberExpression' && this.isOpenField(c)) return this.x.text(c);
		// `handlers[key](x)`, `fns[i](x)`: whatever is there is a function.
		if (c.type === 'MemberExpression' && c.computed && this.x.types.isUnknown(c))
			return this.x.sub.unknown.isCalledByName(c) ? null : this.x.text(c);
		if (c.type === 'MemberExpression' || c.type === 'CallExpression') {
			const t = this.x.kindOf(c);
			// `o.add(1)` of an object literal: the item is a function.
			if (
				c.type === 'MemberExpression' &&
				this.ctx.handwritten &&
				this.x.kindOf(c.object)?.dict === 'record' &&
				!(c.property.type === 'Identifier' && OBJECT_METHODS.has(c.property.name) && !c.computed)
			)
				return this.x.text(c);
			// What a call gives is called only when it is a function.
			if (t?.callable || (c.type === 'CallExpression' && !t && this.ctx.handwritten))
				return this.x.text(c);
		}
		// `(table[key] as Formatter)(x)`
		if (this.ctx.handwritten && bare(c) !== c) {
			const inner = bare(c);
			if (inner.type === 'Identifier')
				return this.invokeTarget({ ...e, callee: inner } as B.CallExpression);
			const isOwn = inner.type === 'MemberExpression' && this.isMethod(inner);
			if (!isOwn && this.x.kindOf(c as B.Expression)?.callable)
				return this.x.text(c as B.Expression);
		}
		// `(o.format ?? String)(v)`: one of several functions.
		if (this.ctx.handwritten && /^(?:Logical|Conditional)Expression$/.test(bare(c).type))
			return this.x.text(c as B.Expression);
		return null;
	}

	/** `this.f(1)` of a field whose type says nothing: TypeScript calls it only when it is a function. */
	private isOpenField(c: B.MemberExpression): boolean {
		if (!this.ctx.handwritten || c.computed || c.property.type !== 'Identifier') return false;
		const owner =
			c.object.type === 'ThisExpression' ? this.ctx.info.cls : this.x.classOf(c.object);
		const field = owner?.members.get(c.property.name.toLowerCase());
		return field?.kind === 'field' && (!field.type || field.type.name === 'Variant');
	}

	/** `bus.on(...)`, a method: what it gives may be a function, but the call is the method's. */
	private isMethod(c: B.MemberExpression): boolean {
		if (c.computed || c.property.type !== 'Identifier') return false;
		const cls =
			c.object.type === 'ThisExpression' ? this.ctx.info.cls : this.x.classOf(c.object);
		return cls?.members.get(c.property.name.toLowerCase())?.kind === 'method';
	}

	/** The result type of a call of a function made in place. */
	resultType(e: B.CallExpression): VbaType | null {
		const inline = immediateFunction(e);
		if (inline) return resultTypeOf(inline, this.ctx);
		if (e.callee.type !== 'Identifier' || !this.ctx.handwritten) return null;
		const made = this.x.proc.lookup(e.callee.name) && this.moduleValue(e.callee.name);
		return made ? resultTypeOf(made, this.ctx) : null;
	}
}

/** Whether a function has nested functions (only then do its names need resolving). */
function needsAnalysis(node: FunctionLike): boolean {
	let found = false;
	const stack: unknown[] = [node.body];
	let budget = 1_000_000;
	while (stack.length > 0 && !found && budget-- > 0) {
		const n = stack.pop();
		if (!n || typeof n !== 'object') continue;
		if (Array.isArray(n)) {
			stack.push(...n);
			continue;
		}
		const o = n as B.Node;
		if (typeof (o as { type?: unknown }).type !== 'string') continue;
		if (isFunctionNode(o) || o.type === 'ObjectMethod') found = true;
		for (const [k, v] of Object.entries(o))
			if (k !== 'loc' && v && typeof v === 'object') stack.push(v);
	}
	return found;
}
