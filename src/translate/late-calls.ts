// Dynamic calls can reach several translated classes. Keep their bound signatures
// separate, and mark storage only where a project member can write back to it.
import type { Argument, Expression } from 'vba-interpreter/lang';
import type {
	BoundProcedure,
	BoundProgram,
	ParamSymbol,
	PropertyGroup,
} from 'vba-interpreter/semantic';

type Access = 'let' | 'set';

export class LateCalls {
	readonly members = new Set<BoundProcedure>();
	readonly refs = new Map<Argument, Expression>();
	private readonly methods = new Map<string, BoundProcedure[]>();
	private readonly assignments = new WeakMap<Expression, Access>();

	constructor(private readonly bound: BoundProgram) {}

	register(proc: BoundProcedure): void {
		if (!proc.module.perInstance || !proc.isPublic || proc.declaration.scope === 'Friend') return;
		const key = proc.name.toLowerCase();
		const group = this.methods.get(key) ?? [];
		group.push(proc);
		this.methods.set(key, group);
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
				const param = key ? proc.params.find((p) => p.name.toLowerCase() === key) : proc.params[i];
				if (!param || param.passing !== 'ByRef' || param.paramArray) return;
				const place = this.argumentPlace(arg.value);
				if (place && byRef(place, param)) this.refs.set(arg, place);
			});
		}
	}

	/** Empty array subscripts name the variable itself. A property call still returns a value. */
	private argumentPlace(e: Expression): Expression | undefined {
		if (e.kind === 'CallOrIndex') {
			if (!e.args.length && this.bound.typeOf(e.target).kind === 'array')
				return this.argumentPlace(e.target);
			if (this.bound.invocation(e)?.kind === 'index') return e;
		}
		if (e.kind !== 'Name' && e.kind !== 'MemberAccess') return;
		const b = this.bound.binding(e);
		if (
			b?.kind === 'variable' ||
			b?.kind === 'implicit' ||
			b?.kind === 'param' ||
			b?.kind === 'udtField'
		)
			return e;
	}
}
