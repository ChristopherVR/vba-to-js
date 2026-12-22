// Turns the written modules of a project into asynchronous ones: settles which procedures wait,
// rewrites the modules, and keeps the call depth of procedures that can call themselves.
import type { BoundProcedure, PropertyGroup } from 'vba-interpreter/semantic';
import { ENTER_CALL, LEAVE_CALL } from '../../bridge/async';
import { call, exprStmt, type ClassMember, type Stmt } from '../../ts/ast';
import type { ModuleContext } from '../context';
import { propertyKey } from '../generated';
import { usesAccessors } from '../members';
import { AwaitPass } from './pass';
import { WaitPlan, type Unit } from './plan';
import type { WaitTags } from './tags';

/** A written module, and the services its translation used. */
export interface WrittenModule {
	readonly ctx: ModuleContext;
	readonly body: Stmt[];
}

export interface AsyncResult {
	/** Properties that must be written as methods for this to work; the project is written again. */
	readonly methods: ReadonlySet<string>;
	readonly bodies: readonly Stmt[][];
	readonly waits: (p: BoundProcedure) => boolean;
}

/** The names of the properties written as methods, as a member access spells them. */
const memberNames = (keys: ReadonlySet<string>): ReadonlySet<string> =>
	new Set([...keys].map((k) => k.slice(k.indexOf('.') + 1)));

export function awaitProject(
	modules: readonly WrittenModule[],
	tags: WaitTags,
	methods: ReadonlySet<string>,
): AsyncResult {
	const [first] = modules;
	if (!first) return { methods, bodies: [], waits: () => false };
	const plan = new WaitPlan(first.ctx.bound);
	const names = memberNames(methods);
	const passes = modules.map((m) => new AwaitPass(m.ctx, tags, plan, names));
	const before = modules.map((m) => identifiers(m.body));
	let bodies: Stmt[][];
	do bodies = modules.map((m, i) => (passes[i] as AwaitPass).module(m.body));
	while (plan.solve());
	const needed = new Set(methods);
	for (const m of modules)
		for (const group of m.ctx.module.groups.values())
			if (usesAccessors(group) && accessors(group).some((p) => plan.has(p)))
				needed.add(propertyKey(group));
	const recursive = plan.recursive();
	const counted = (proc: Unit | undefined, isPublic: boolean): boolean =>
		!!proc && plan.has(proc) && (recursive.has(proc) || (plan.keepsLines && isPublic));
	bodies = bodies.map((body, i) => {
		const { ctx } = modules[i] as WrittenModule;
		const out = new DepthCounter(ctx, counted, tags).module(
			body,
			(modules[i] as WrittenModule).body,
		);
		const after = identifiers(out);
		// Helpers only the synchronous form used are no longer imported.
		const unused = [...(before[i] as Set<string>)].filter((n) => !after.has(n));
		const kept = ctx.imports.helperNames().map((n) => localName(ctx, n));
		ctx.imports.retain(
			new Set(kept.filter((n) => after.has(n) || !(unused.includes(n) || /Async$/.test(n)))),
		);
		return out;
	});
	return { methods: needed, bodies, waits: (p) => plan.has(p) };
}

const localName = (ctx: ModuleContext, helper: string): string => {
	const local = ctx.imports.helper(helper);
	return local.kind === 'id' ? local.name : helper;
};

const accessors = (group: PropertyGroup): BoundProcedure[] =>
	[group.get, group.let, group.set].filter((p) => p !== null);

/** Every name a module's code mentions. */
function identifiers(root: unknown): Set<string> {
	const out = new Set<string>();
	const stack: unknown[] = [root];
	while (stack.length > 0) {
		const n = stack.pop();
		if (typeof n !== 'object' || n === null) continue;
		const { kind, name } = n as { kind?: unknown; name?: unknown };
		if (kind === 'id') out.add(String(name));
		stack.push(...Object.values(n));
	}
	return out;
}

/** `enterCall(); try { ... } finally { leaveCall(); }` around the procedures that need it. */
class DepthCounter {
	constructor(
		private readonly ctx: ModuleContext,
		private readonly counted: (proc: Unit | undefined, isPublic: boolean) => boolean,
		private readonly tags: WaitTags,
	) {}

	module(body: Stmt[], original: readonly Stmt[]): Stmt[] {
		return body.map((s, i) => {
			const from = original[i];
			if (s.kind === 'function' && from?.kind === 'function') return this.wrap(s, from.body);
			if (s.kind !== 'class' || from?.kind !== 'class') return s;
			const members = s.members.map((m, j): ClassMember => {
				const source = from.members[j];
				return 'body' in m && source && 'body' in source ? this.wrap(m, source.body) : m;
			});
			return { ...s, members };
		});
	}

	private wrap<T extends { readonly body: readonly Stmt[] }>(s: T, original: readonly Stmt[]): T {
		const proc = this.tags.bodies.get(original);
		if (!this.counted(proc, !!proc?.isPublic)) return s;
		const isDirective = (x: Stmt) => x.kind === 'expr' && x.expr.kind === 'str';
		const start = s.body.findIndex((x) => !isDirective(x));
		const code = start < 0 ? [] : s.body.slice(start);
		const block: Stmt = {
			kind: 'try',
			block: code,
			finalizer: [exprStmt(call(this.ctx.imports.helper(LEAVE_CALL)))],
		};
		const enter = exprStmt(call(this.ctx.imports.helper(ENTER_CALL)));
		return { ...s, body: [...s.body.slice(0, s.body.length - code.length), enter, block] };
	}
}
