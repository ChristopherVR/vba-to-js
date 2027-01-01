// The imports a translated module needs, collected while its code is written: helpers (values
// and types), names of other translated modules, and the host object. A helper whose name the
// module declares itself is imported under an alias.
import { isJsMachinery } from '../bridge/names';
import { call, id, str, type Expr, type Stmt } from '../ts/ast';

export class ImportSet {
	private readonly helpers = new Map<string, string>();
	private readonly helperTypes = new Set<string>();
	/** The names imported from each module, and whether each is only a type (a record). */
	private readonly named = new Map<string, Map<string, boolean>>();
	/** The modules imported whole, each with its local name. */
	private readonly namespaces = new Map<string, string>();
	/** The local name of the host object, once the module uses it. */
	private host: string | undefined;
	/** Which module each named import comes from. */
	private readonly owners = new Map<string, string>();
	private readonly reservedLocals = new Set<string>();

	constructor(
		private readonly helpersFrom: string,
		private readonly hostFrom: string,
		/** What a relative import of another module ends in (`.js` for standalone output). */
		private readonly suffix: string,
		/** Names the module declares at top level, which helpers must not shadow. */
		private readonly taken: ReadonlySet<string>,
	) {}

	/** Prevent an import allocated later from shadowing a translated local alias. */
	reserveLocal(name: string): void {
		this.reservedLocals.add(name.toLowerCase());
	}

	private unavailable(name: string): boolean {
		const key = name.toLowerCase();
		return this.taken.has(key) || this.reservedLocals.has(key);
	}

	/** A name the module declares or already imports from another module. */
	private claimed(name: string): boolean {
		return this.unavailable(name) || this.owners.has(name.toLowerCase());
	}

	/** Whether a new local alias would capture a module's existing value import. */
	isTaken(name: string): boolean {
		const key = name.toLowerCase();
		return this.unavailable(key) || this.owners.has(key) || this.isImported(key);
	}

	/** Whether a helper or the host object already has the name (in lower case). */
	private isImported(key: string): boolean {
		return (
			[...this.helpers.values()].some((local) => local.toLowerCase() === key) ||
			this.host?.toLowerCase() === key
		);
	}

	/** A helpers value, as the identifier the module uses for it. */
	helper(name: string): Expr {
		let local = this.helpers.get(name);
		if (local === undefined) {
			local = this.claimed(name) ? this.alias(name.replace('$', 'S')) : name;
			this.helpers.set(name, local);
		}
		return id(local);
	}

	/** `vba_name`, else `vba2_name`, ...: a local name for an import no VBA name takes. */
	private alias(name: string): string {
		const inUse = new Set([...this.helpers.values()].map((n) => n.toLowerCase()));
		let local = `vba_${name}`;
		for (let i = 2; this.claimed(local) || inUse.has(local.toLowerCase()); i++)
			local = `vba${i}_${name}`;
		return local;
	}

	/** The helper a local name stands for. */
	helperOf(local: string): string | undefined {
		for (const [name, used] of this.helpers) if (used === local) return name;
		return undefined;
	}

	/** Forgets the helpers the module no longer names. */
	retain(locals: ReadonlySet<string>): void {
		for (const [name, local] of this.helpers) if (!locals.has(local)) this.helpers.delete(name);
	}

	/** The helpers (exported names) the module uses as values. */
	helperNames(): string[] {
		return [...this.helpers.keys()];
	}

	/** The helpers type aliases the module uses. */
	helperTypeNames(): string[] {
		return [...this.helperTypes];
	}

	/** A helpers type alias (`Long`, `Ref`); returns its name. */
	type(name: string): string {
		this.helperTypes.add(name);
		return name;
	}

	/**
	 * A name exported by another translated module (`import { Foo } from './Module2'`), or
	 * `Module2.Foo` when the source qualified it or another declaration takes its name.
	 * A VBA local can also be called Module2, in which case prefer the named import.
	 */
	fromModule(module: string, name: string, qualified = false, onlyType = false): Expr {
		const key = name.toLowerCase();
		const owner = this.owners.get(key);
		const explicit = qualified && (this.namespaces.has(module) || !this.isTaken(module));
		const other = owner === undefined ? this.isImported(key) : owner !== module;
		if (explicit || this.unavailable(key) || other) {
			// `Module2.prototype` reaches nothing on a module namespace, but the printer writes no
			// member of JavaScript's own machinery bare.
			return isJsMachinery(name)
				? call(this.helper('vbMember'), [this.namespace(module), str(name)])
				: { kind: 'member', object: this.namespace(module), name };
		}
		this.owners.set(key, module);
		let names = this.named.get(module);
		if (!names) {
			names = new Map();
			this.named.set(module, names);
		}
		names.set(name, onlyType);
		return id(name);
	}

	/** Another module as a namespace (`import * as Module2 from './Module2'`). */
	namespace(module: string): Expr {
		let local = this.namespaces.get(module);
		if (local === undefined) {
			// `Function Person() As Person` stands beside the class it makes an object of.
			local = this.taken.has(module.toLowerCase()) ? this.alias(module) : module;
			this.namespaces.set(module, local);
			this.reserveLocal(local);
		}
		return id(local);
	}

	/** The host object. */
	hostObject(): Expr {
		this.host ??= this.claimed('host') ? this.alias('host') : 'host';
		return id(this.host);
	}

	/** Whether the module reads the host object. */
	get usesHost(): boolean {
		return this.host !== undefined;
	}

	/** The import declarations, helpers first. */
	declarations(): Stmt[] {
		const out: Stmt[] = [];
		const helpers = [...this.helpers].sort(([a], [b]) => a.localeCompare(b));
		const types = [...this.helperTypes].filter((t) => !this.helpers.has(t)).sort();
		if (helpers.length > 0 || types.length > 0) {
			out.push({
				kind: 'import',
				names: helpers.map(([name, local]) => ({
					name,
					alias: local === name ? undefined : local,
				})),
				types,
				from: this.helpersFrom,
			});
		}
		if (this.host !== undefined) {
			const alias = this.host === 'host' ? undefined : this.host;
			out.push({ kind: 'import', names: [{ name: 'host', alias }], from: this.hostFrom });
		}
		for (const [module, local] of [...this.namespaces].sort(([a], [b]) => (a < b ? -1 : 1))) {
			out.push({ kind: 'import', names: [], namespace: local, from: `./${module}${this.suffix}` });
		}
		for (const [module, names] of [...this.named].sort(([a], [b]) => a.localeCompare(b))) {
			if (this.namespaces.has(module) && names.size === 0) continue;
			out.push({
				kind: 'import',
				names: [...names]
					.sort(([a], [b]) => (a < b ? -1 : 1))
					.map(([name, onlyType]) => ({ name, onlyType })),
				from: `./${module}${this.suffix}`,
			});
		}
		return out;
	}
}
