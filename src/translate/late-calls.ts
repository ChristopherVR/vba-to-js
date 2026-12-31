// Dynamic calls can reach several translated classes. Keep their bound signatures
// separate, and mark storage only where a project member can write back to it.
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	PropertyGroup,
} from 'vba-interpreter/semantic';
import { holdsObject } from './lifetime';
import { lateName } from './members';

type Access = 'let' | 'set';

export class LateCalls {
	readonly members = new Set<BoundProcedure>();
	readonly refs = new Map<Argument, Expression>();
	/** Names (lower case) read or called through a Variant or an Object somewhere in the project. */
	private readonly names = new Set<string>();
	private anyName = false;
	/** The names read through an object whose class is not known. */
	private readonly unknown = new Set<string>();
	/** The names among them that something is stored into. */
	private readonly stored = new Set<string>();
	private anyStored = false;
	/** The public variables and properties of the project's classes. */
	private readonly typed = new Set<string>();
	private readonly methods = new Map<string, BoundProcedure[]>();
	/** Names called as a statement, or given arguments: a variable of a class takes neither. */
	private readonly calls = new Set<string>();
	private readonly assignments = new WeakMap<Expression, Access>();

	constructor(private readonly bound: BoundProgram) {
		for (const m of bound.modules) {
			if (!m.perInstance) continue;
			for (const v of m.variables) if (v.isPublic) this.typed.add(v.name.toLowerCase());
			for (const g of m.groups.values()) if (!g.method) this.typed.add(g.name.toLowerCase());
		}
	}

	register(proc: BoundProcedure): void {
		if (!proc.module.perInstance || proc.declaration.scope === 'Friend') return;
		const key = lateName(this.bound, proc)?.toLowerCase();
		if (key === undefined) return;
		const group = this.methods.get(key) ?? [];
		group.push(proc);
		this.methods.set(key, group);
	}

	/** `o.Name` read where the class of `o` is not known. */
	read(name: string): void {
		this.unknown.add(name.toLowerCase());
	}

	/** Whether such a read may give the member. */
	reads(name: string): boolean {
		return this.anyName || this.unknown.has(name.toLowerCase());
	}

	/** `o.Name` on an object of unknown class; without a name, any member (CallByName). */
	name(name?: string): void {
		if (name === undefined) this.anyName = true;
		else this.names.add(name.toLowerCase());
	}

	/** Whether late-bound code may call a member of this name. */
	callsName(name: string): boolean {
		return this.calls.has(name.toLowerCase());
	}

	/** `o.Name = v` on an object of unknown class; without a name, any member (CallByName). */
	store(name?: string): void {
		if (name === undefined) this.anyStored = true;
		else this.stored.add(name.toLowerCase());
	}

	/** Whether late-bound code may store into a member of this name. */
	stores(name: string): boolean {
		return this.anyStored || this.stored.has(name.toLowerCase());
	}

	/**
	 * Whether a store may reach a member of the project with a type to convert to, or a Property
	 * that takes the value as it is given.
	 */
	converts(name: string): boolean {
		return this.typed.has(name.toLowerCase());
	}

	/** Whether a method of this name has a parameter that can hold an object. */
	keepsObjects(name: string): boolean {
		return !!this.methods
			.get(name.toLowerCase())
			?.some((m) => m.params.some((p) => p.paramArray || holdsObject(p.type)));
	}

	/** Whether a class of the project has a member of this name. */
	declares(name: string): boolean {
		const key = name.toLowerCase();
		return this.typed.has(key) || this.methods.has(key);
	}

	/** Whether a late reference may reach a member of this name, which must then not be private. */
	reaches(name: string): boolean {
		return this.anyName || this.names.has(name.toLowerCase());
	}

	assignment(target: Expression, access: Access): void {
		this.assignments.set(target, access);
	}

	visit(
		name: string,
		target: Expression | undefined,
		args: readonly Argument[],
		group: PropertyGroup | undefined,
		byRef: (place: Expression, param: ParamSymbol) => boolean,
	): void {
		const access = target && this.assignments.get(target);
		if (!group && (!target || args.length)) this.calls.add(name.toLowerCase());
		const contract = access ? group?.forAccess(access) : group?.reader;
		const candidates = contract ? [contract] : this.methods.get(name.toLowerCase());
		for (const proc of candidates ?? []) {
			const setter =
				proc.kind === 'PropertyLet' ? 'let' : proc.kind === 'PropertySet' ? 'set' : undefined;
			if (access !== setter) {
				// A read-only getter can still be invoked by a default Let.
				if (!contract && access === 'let' && proc.kind === 'PropertyGet') this.members.add(proc);
				continue;
			}
			if (!contract) this.members.add(proc);
			args.forEach((arg, i) => {
				if (!arg.value || arg.byVal || arg.value.kind === 'Paren') return;
				const key = arg.name?.name.toLowerCase();
				const last = proc.params.at(-1);
				const param = key
					? proc.params.find((p) => p.name.toLowerCase() === key)
					: (proc.params[i] ?? (last?.paramArray ? last : undefined));
				if (!param || param.passing !== 'ByRef') return;
				const place = this.argumentPlace(arg.value);
				if (place && byRef(place, param)) this.refs.set(arg, place);
			});
		}
	}

	/** The variables `CallByName(o, name, kind, ...args)` passes by reference. */
	byName(
		name: string | undefined,
		args: readonly Argument[],
		byRef: (place: Expression, param: ParamSymbol) => boolean,
	): void {
		for (const key of name === undefined ? this.methods.keys() : [name.toLowerCase()])
			this.visit(key, undefined, args, undefined, byRef);
	}

	/** `CallByName(o, name, ...)`: any method of that name, or any when it is computed. */
	called(name?: string): void {
		for (const [key, procs] of this.methods)
			if (name === undefined || key === name.toLowerCase())
				for (const proc of procs) this.members.add(proc);
	}

	/** Empty array subscripts name the variable itself. A property call still returns a value. */
	argumentPlace(e: Expression): Expression | undefined {
		if (e.kind === 'CallOrIndex') {
			if (!e.args.length && this.bound.typeOf(e.target).kind === 'array')
				return this.argumentPlace(e.target);
			const inv = this.bound.invocation(e)?.kind;
			// An element of the array a Variant holds, too.
			if (inv === 'index' || (inv === 'dynamic' && this.argumentPlace(e.target))) return e;
		}
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return;
		const b = this.bound.binding(e);
		if (
			b?.kind === 'variable' ||
			b?.kind === 'implicit' ||
			b?.kind === 'param' ||
			b?.kind === 'udtField' ||
			// A name nothing declares is a variable, unless the host object has it.
			(b?.kind === 'dynamic' && b.fallback)
		)
			return e;
	}
}
