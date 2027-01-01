// The names the translator makes up at module level: a user type's factory (`newPoint`), the
// setter other modules assign a variable through (`let_Total`), a Property procedure written as a
// function (`get_Item`), a hoisted Static local (`Tick_n`). Each is the readable name unless VBA
// code in the module already spells it (`Function newPoint`, a local `let_Total`), when a number
// is added (`newPoint2`). The choice depends only on the owning module, so every module that
// reaches the name computes the same one.
import type { BoundModule, BoundProgram, PropertyGroup } from 'vba-interpreter/semantic';

/** The made-up names of one module. */
export class GeneratedNames {
	private readonly made = new Map<string, string>();
	/** The names of Static locals, by the variable, and all of them in lower case. */
	private readonly statics = new Map<object, string>();
	private readonly used = new Set<string>();

	constructor(
		/** Lower-case TypeScript names every VBA name of the module is written as. */
		private readonly taken: ReadonlySet<string>,
		readonly qualified: ReadonlySet<PropertyGroup>,
		/** Properties whose procedures wait: methods, as an accessor cannot be asynchronous. */
		readonly waiting: ReadonlySet<PropertyGroup> = new Set(),
	) {}

	/** `base`, or `base2`, `base3`, ... when a VBA name of the module is written that way. */
	name(base: string): string {
		const key = base.toLowerCase();
		let name = this.made.get(key);
		if (name === undefined) {
			name = base;
			for (let i = 2; this.isUsed(name); i++) name = `${base}${i}`;
			this.made.set(key, name);
		}
		return name;
	}

	private isUsed(name: string): boolean {
		return this.taken.has(name.toLowerCase()) || this.used.has(name.toLowerCase());
	}

	/** The factory of a user-defined type, given its TypeScript name. */
	factory(udt: string): string {
		return this.name(`new${udt}`);
	}

	/** The setter of a module variable another module assigns. */
	setter(variable: string): string {
		return this.name(`let_${variable}`);
	}

	/** A Property procedure written as a function: `get_X`, `let_X` or `set_X`. */
	accessor(prefix: 'get' | 'let' | 'set', member: string): string {
		return this.name(`${prefix}_${member}`);
	}

	/** A Static local hoisted next to its procedure (or into a field): `Procedure_name`. */
	hoisted(procedure: string, local: string): string {
		return this.name(`${procedure}_${local}`);
	}

	/**
	 * The hoisted name of one Static local. The Get and the Let of a property can both have a
	 * `Static n`: the second is `let_Procedure_n`.
	 */
	staticLocal(variable: object, procedure: string, local: string, access: string | null): string {
		const known = this.statics.get(variable);
		if (known !== undefined) return known;
		const base = `${procedure}_${local}`;
		const made = new Set([...this.made.values()].map((n) => n.toLowerCase()));
		const isFree = (n: string) => !this.isUsed(n) && !made.has(n.toLowerCase());
		const second = access && this.used.has(base.toLowerCase()) ? `${access}_${base}` : base;
		let name = second;
		for (let i = 2; !isFree(name); i++) name = `${second}${i}`;
		this.statics.set(variable, name);
		this.used.add(name.toLowerCase());
		return name;
	}
}

/** A property of the project, by name. */
export const propertyKey = (group: PropertyGroup): string =>
	`${group.module.name}.${group.name}`.toLowerCase();

/** The made-up names of every module of a program, built on first use. */
export class ProgramNames {
	private readonly byModule = new Map<string, GeneratedNames>();
	private readonly qualified = new Set<PropertyGroup>();
	private readonly qualifiedClasses = new Set<BoundModule>();
	private readonly waiting = new Set<PropertyGroup>();

	constructor(
		private readonly bound: BoundProgram,
		/** How a VBA name is written in TypeScript (the naming option, then the encoding). */
		private readonly valueName: (name: string) => string,
		/** Properties to write as methods, as `propertyKey` names them. */
		waiting: ReadonlySet<string> = new Set(),
	) {
		for (const module of waiting.size ? bound.modules : [])
			for (const group of module.groups.values())
				if (waiting.has(propertyKey(group))) this.waiting.add(group);
		// A collision on any implementer requires one consistent name on all of
		// them, including the interface declaration used as their TypeScript type.
		for (const module of bound.modules) {
			const seen = new Map<string, PropertyGroup>();
			for (const iface of module.implements) {
				for (const [key, group] of iface.groups) {
					const prior = seen.get(key);
					if (prior) {
						this.qualified.add(prior);
						this.qualifiedClasses.add(prior.module);
					}
					if (prior || module.members.has(key)) {
						this.qualified.add(group);
						this.qualifiedClasses.add(iface);
					}
					seen.set(key, group);
				}
			}
		}
	}

	usesQualifiedMembers(module: BoundModule): boolean {
		return (
			this.qualifiedClasses.has(module) ||
			module.implements.some((iface) => this.qualifiedClasses.has(iface))
		);
	}

	/** The made-up names of a module, by its name. */
	of(moduleName: string): GeneratedNames {
		const key = moduleName.toLowerCase();
		let names = this.byModule.get(key);
		if (!names) {
			const module = this.bound.modules.find((m) => m.name.toLowerCase() === key);
			names = new GeneratedNames(
				module ? this.vbaNames(module) : new Set(),
				this.qualified,
				this.waiting,
			);
			this.byModule.set(key, names);
		}
		return names;
	}

	/** Every name VBA code of the module declares, as written in TypeScript, lower-case. */
	private vbaNames(m: BoundModule): Set<string> {
		const names = [
			m.name,
			...[...m.variables, ...m.consts, ...m.enums, ...m.udts, ...m.declares].map((s) => s.name),
			...[...m.groups.values()].map((g) => g.name),
			...m.procedures.flatMap((p) =>
				[...p.params, ...p.locals, ...p.statics, ...p.consts].map((s) => s.name),
			),
		];
		return new Set(names.map((n) => this.valueName(n).toLowerCase()));
	}
}
