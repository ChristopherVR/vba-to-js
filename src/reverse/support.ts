// The support module: small VBA procedures several substitutes call, so the code they write
// stays one readable line (`TsSupport.ArrayPush xs, x` rather than six lines of `ReDim
// Preserve`). Only the procedures a project uses are written, with those they call. Each is plain
// VBA that runs in any host (the Dictionary ones need the Scripting runtime, which Windows has);
// the module's name comes from the program's names, so it never takes one the TypeScript uses.
// Procedures are grouped by value, array, string and number. Factories for classes whose
// constructor takes arguments are made here, per class.
import type { NameAllocator } from './names-alloc';
import type { PlannedProcedure } from './output';
import { ARRAY_PROCEDURES } from './support-arrays';
import { BASIC_PROCEDURES } from './support-basic';
import { BIGINT_PROCEDURES } from './support-bigint';
import { EQUALITY_PROCEDURES } from './support-equality';
import { ERROR_PROCEDURES } from './support-errors';
import { JSON_PROCEDURES } from './support-json';
import { FETCH_PROCEDURES } from './support-fetch';
import { FILE_PROCEDURES } from './support-files';
import { LOCALE_PROCEDURES } from './support-locale';
import { MATH_PROCEDURES } from './support-math';
import { ASKED_PROCEDURES } from './support-asked';
import { MEMBER_PROCEDURES } from './support-members';
import { MATCHER_PROCEDURES } from './support-matcher';
import { NamedMembers } from './support-named';
import { ORDER_PROCEDURES } from './support-order';
import { TABLE_PROCEDURES } from './support-table';
import { TYPED_PROCEDURES } from './support-typed';
import { NUMBER_TEXT_PROCEDURES } from './support-number-text';
import { PATTERN_PROCEDURES } from './support-pattern';
import type { SupportProcedure } from './support-procedure';
import { OTHER_PROCEDURES } from './support-others';
import { PROXY_PROCEDURES } from './support-proxies';
import { SYMBOL_PROCEDURES } from './support-symbols';
import { JOB_PROCEDURES } from './support-jobs';
import { PROMISE_PROCEDURES } from './support-promises';
import { DATE_PROCEDURES } from './support-dates';
import { LIBRARY_PROCEDURES } from './support-library';
import { withLists, type ListClass } from './support-lists';
import { ASKED, refined, refinementUses } from './support-refine';
import { REGEXP_PROCEDURES } from './support-regexp';
import { SHOW_PROCEDURES } from './support-show';
import { STRING_PROCEDURES } from './support-strings';
import { COLLATION_PROCEDURES } from './support-collation';
import { UNICODE_PROCEDURES } from './support-unicode';
import { VALUE_PROCEDURES } from './support-values';

/** The procedures, in the order they are written. */
const PROCEDURES: Readonly<Record<string, SupportProcedure>> = {
	...MATH_PROCEDURES,
	...BASIC_PROCEDURES,
	...VALUE_PROCEDURES,
	...SHOW_PROCEDURES,
	...ORDER_PROCEDURES,
	...ASKED_PROCEDURES,
	...TABLE_PROCEDURES,
	...TYPED_PROCEDURES,
	...MEMBER_PROCEDURES,
	...ARRAY_PROCEDURES,
	...STRING_PROCEDURES,
	...REGEXP_PROCEDURES,
	...PATTERN_PROCEDURES,
	...MATCHER_PROCEDURES,
	...JSON_PROCEDURES,
	...BIGINT_PROCEDURES,
	...JOB_PROCEDURES,
	...PROMISE_PROCEDURES,
	...SYMBOL_PROCEDURES,
	...PROXY_PROCEDURES,
	...OTHER_PROCEDURES,
	...FETCH_PROCEDURES,
	...FILE_PROCEDURES,
	...LOCALE_PROCEDURES,
	...ERROR_PROCEDURES,
	...EQUALITY_PROCEDURES,
	...LIBRARY_PROCEDURES,
	...NUMBER_TEXT_PROCEDURES,
	...UNICODE_PROCEDURES,
	...COLLATION_PROCEDURES,
	...DATE_PROCEDURES,
};

/** Whether the support module may have a procedure of a name, which another module's must not hide. */
export const isSupportName = (name: string): boolean => SUPPORT_NAMES.has(name.toLowerCase());
const SUPPORT_NAMES = new Set(Object.keys(PROCEDURES).map((n) => n.toLowerCase()));

/** The procedures that end in a ParamArray, and the place of it. */
const MANY = new Map(
	Object.entries(PROCEDURES).flatMap(([name, { lines }]) => {
		const head = lines.find((l) => /^P\w+ (?:Function|Sub) /.test(l)) ?? '';
		const at = head.indexOf('ParamArray');
		return at < 0
			? []
			: [[name.toLowerCase(), head.slice(0, at).split(',').length - 1] as [string, number]];
	}),
);

export class SupportLibrary {
	private moduleName: string | null = null;
	private readonly used = new Set<string>();
	/** Factories made for this program's classes: class (lower case) to procedure. */
	private readonly factories = new Map<string, { name: string; procedure: SupportProcedure }>();

	/** Procedures of the table whose text this program decides (see `provide`). */
	private readonly provided = new Map<string, () => SupportProcedure>();

	constructor(private readonly names: NameAllocator) {}

	/** `TypeOfValue` for a `typeof` of the program, which tells functions and symbols too. */
	typeOf(): string {
		this.used.add(ASKED);
		return this.call('TypeOfValue');
	}

	/** Whether a call gives a function value its arguments as one array: `f(...xs)`. */
	appliesAll = false;

	/** The members that are called and read by a name the program writes out. */
	readonly named = new NamedMembers();

	/** The classes of function values, one for each module that has some. */
	private readonly functionClasses: string[] = [];

	/** Adds a class of function values, which `IsFunction` knows. */
	functionClass(name: string): void {
		this.functionClasses.push(name);
		this.provided.set('IsFunction', () => {
			const names = this.functionClasses.map((c) => `"${c}"`).join(', ');
			const lines = [
				"' Whether a value is a function value: an object of a class made for them.",
				'Public Function IsFunction(ByVal value As Variant) As Boolean',
				'\tSelect Case TypeName(value)',
				`\t\tCase ${names}`,
				'\t\t\tIsFunction = True',
				'\tEnd Select',
				'End Function',
			];
			return { uses: [], lines };
		});
	}

	/** Gives a procedure of the table the text this program needs, asked for at the end. */
	provide(procedure: string, text: () => SupportProcedure): void {
		this.provided.set(procedure, text);
		this.use(procedure);
	}

	/** The support module's name (taken on first use). */
	get name(): string {
		this.moduleName ??= this.names.fresh('TsSupport');
		return this.moduleName;
	}

	/** The qualified name of a support procedure (`TsSupport.ArrayPush`); marks it used. */
	call(procedure: string): string {
		this.use(procedure);
		return `${this.name}.${procedure}`;
	}

	/** The classes of the program whose objects hold an array. */
	lists: readonly ListClass[] = [];

	/** Procedures written in another form for this project. */
	private replaced: Readonly<Record<string, SupportProcedure>> = {};

	/** Writes procedures in another form, those used so far too. */
	replace(procedures: Readonly<Record<string, SupportProcedure>>): void {
		this.replaced = { ...this.replaced, ...procedures };
		for (const [name, { uses }] of Object.entries(procedures))
			if (this.used.has(name)) for (const u of uses) this.use(u);
	}

	/** The names of every procedure the module can hold. */
	static readonly all: readonly string[] = Object.keys(PROCEDURES);

	/** Whether a procedure of the module has several parameters. */
	static takesMany(procedure: string): boolean {
		const { lines = [] } = Object.hasOwn(PROCEDURES, procedure) ? PROCEDURES[procedure]! : {};
		const head = lines.find((l) => l.startsWith('Public ')) ?? '';
		return head.includes(',') || head.includes('ParamArray');
	}

	/** Where the ParamArray of a procedure begins, by its name in lower case. */
	static manyFrom(procedure: string): number | null {
		return MANY.get(procedure) ?? null;
	}

	/** Whether a function of the program has properties of its own. */
	get hasFunctionFields(): boolean {
		return this.used.has('FunctionFields');
	}

	/** Whether objects of classes may have fields that their class does not have. */
	get hasOthers(): boolean {
		return this.used.has('OthersOf');
	}

	/** Whether the program asks a function for its name, or how many arguments it takes. */
	get asksFunctions(): boolean {
		return this.used.has('FunctionName') || this.used.has('FunctionLength');
	}

	private use(procedure: string): void {
		if (this.used.has(procedure)) return;
		const p = this.replaced[procedure] ?? PROCEDURES[procedure];
		if (!p) throw new Error(`No support procedure ${procedure}`);
		this.used.add(procedure);
		for (const u of p.uses) this.use(u);
	}

	/**
	 * The factory of a class whose constructor takes arguments: `NewC(a, b)` makes a `C` and
	 * calls its `init` procedure with them (when it has one). The last `optional` of them may be left
	 * out, and those at the places `changed` are arrays that the constructor changes.
	 */
	factory(
		cls: string,
		init: string,
		params: number,
		optional: number,
		changed: readonly number[] = [],
	): string {
		const key = cls.toLowerCase();
		const known = this.factories.get(key);
		if (known) return `${this.name}.${known.name}`;
		const name = this.names.fresh(`New${cls}`);
		const args = Array.from({ length: params }, (_, i) => `a${i + 1}`);
		const list = args
			.map(
				(a, i) =>
					`${i >= params - optional ? 'Optional ' : ''}${changed.includes(i) ? 'ByRef' : 'ByVal'} ${a} As Variant`,
			)
			.join(', ');
		const lines = [
			`' A new ${cls}, ${
				init
					? `made with the arguments of its TypeScript constructor (new ${cls}(...))`
					: 'for a use of one of its members where it is made (VBA has no (New C).Member)'
			}.`,
			`Public Function ${name}(${list}) As ${cls}`,
			`\tSet ${name} = New ${cls}`,
			...(init ? [`\t${name}.${init} ${args.join(', ')}`] : []),
			'End Function',
		];
		this.factories.set(key, { name, procedure: { uses: [], lines } });
		return `${this.name}.${name}`;
	}

	private listed(name: string, p: SupportProcedure): SupportProcedure {
		return this.lists.reduce((made, list) => withLists(name, made, list), p);
	}

	/** The module's lines, or null when nothing used it. */
	render(indent: string): string[] | null {
		if (this.used.size === 0 && this.factories.size === 0) return null;
		for (const [, text] of this.provided) for (const u of text().uses) this.use(u);
		// What one refinement calls may be what another waits for.
		for (let known = -1; known !== this.used.size;) {
			known = this.used.size;
			for (const u of refinementUses(this.used)) this.use(u);
		}
		const out = [
			`Attribute VB_Name = "${this.name}"`,
			"' Procedures the reverse translator's substitutes call (vba-to-js).",
			'Option Explicit',
		];
		const procedures = [
			...Object.entries(PROCEDURES)
				.filter(([name]) => this.used.has(name))
				.map(([name, p]) =>
					this.listed(
						name,
						this.named.refine(
							name,
							refined(name, this.replaced[name] ?? this.provided.get(name)?.() ?? p, this.used),
						),
					),
				),
			...[...this.factories.values()].map((f) => f.procedure),
		];
		out.push(...new Set(procedures.flatMap((p) => p.declares ?? [])));
		for (const p of procedures) {
			out.push('');
			for (const l of p.lines) out.push(l.replace(/^\t+/, (t) => indent.repeat(t.length)));
		}
		return out;
	}

	procedures(): PlannedProcedure[] {
		return [
			...Object.keys(PROCEDURES).filter((name) => this.used.has(name)),
			...[...this.factories.values()].map(({ name }) => name),
		].map((name) => {
			const text = PROCEDURES[name]?.lines.join('\n') ?? '';
			return {
				name,
				kind: /^(?:Public|Private) Sub /m.test(text) ? 'Sub' : 'Function',
				scope: /^Private /m.test(text) ? 'Private' : 'Public',
			};
		});
	}
}
