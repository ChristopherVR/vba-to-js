// What the pipeline tells the compiler core about the program's host.

export interface LowerOptions {
	/** Emit `$c.ln = n` before each statement so errors report their line (default true). */
	readonly lineInfo: boolean;
	/** Document modules that load as UserForms on first use, by lower-case name. */
	readonly lazyForms?: ReadonlySet<string>;
	/** The host queues document events: they are taken after statements that waited. */
	readonly hostEvents?: boolean;
	/** Form instances have a host object, which is disconnected when they go. */
	readonly formObjects?: boolean;
	/** Procedures that loop or recurse yield to the event loop now and then. */
	readonly yields?: boolean;
	/** Emit pause points and frames for a debugger; every procedure can then wait. */
	readonly debug?: boolean;
	/** The text of a module: a loop that ends on the line of its last statement is told by it. */
	readonly sourceOf?: (module: string) => string;
}
