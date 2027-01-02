// What the reverse translator knows about the whole program before it writes any module: each
// file's module name and kind, and the names and types it declares (functions, variables,
// classes and their members, user-defined types, enums). Writing one module needs the others'
// (a call's result type, whether a name is a class, which members an interface has).
//
// A VBA class is a module of its own, so a class that shares its file with other declarations
// becomes a class module beside the file's standard module, and so does an interface with
// methods (VBA's interfaces are classes whose procedures are empty). Each such module reads only
// the comments in its own lines.
import type * as B from '@babel/types';
import type { Bases, CollectionKind, Collections, Desugared, RegexpForms } from './desugar';
import { factoryRecord } from './record-factory';
import { classInfoOf, initialType, isMethodInterface, type ClassInfo } from './class-info';
import type { ReversedModuleKind } from './options';
import { declarationOf, fileHeader } from './file-header';
import { ProgramFunctions } from './order/functions';
import type { TsSource } from './source';

import { vbaName, vbaNameProblem } from '../bridge/vba-names';
import { appliedClass } from './generic-classes';
import { KeyNames } from './key-names';
import { hasWholeKeys } from './key-order';
import { isPlain, isStructured } from './shapes';
import { openVariables } from './open-variables';
import { StaticTypes } from './static-types';
import { ModuleUses } from './module-uses';
import { NullNames } from './null-names';
import { withoutMarks } from './own-names';

export { declarationOf, isHelpersSource } from './file-header';
import { asType, type Generics } from './desugar/type-parameters';
import { constantKind } from './desugar/enum-values';
import { find } from './desugar/rewrite';
import type { Generic } from './shapes';
import {
	heldArray,
	heldInVariant,
	typeNamed,
	VARIANT,
	vbaTypeOf,
	type TypeNames,
	type VbaType,
} from './types';

export type { ClassInfo, MemberInfo } from './class-info';
import { restPlaces } from './me-arguments';
import { wideInterfaces } from './wide-interfaces';

export interface ModuleInfo {
	readonly name: string;
	readonly kind: ReversedModuleKind;
	readonly source: TsSource;
	/** The index of the file the module comes from. */
	readonly file: number;
	/** The comments the module writes (all of the file's, or those in its own lines). */
	readonly comments: readonly B.Comment[];
	/** Plain TypeScript: no `// @vba` pragma and no import of the helpers (see file-header.ts). */
	readonly handwritten: boolean;
	/** For a module split out of a file: the class or interface it holds. */
	readonly only: B.ClassDeclaration | B.TSInterfaceDeclaration | null;
	/** The classes and interfaces the file's other modules hold (this module skips them). */
	readonly split: ReadonlySet<B.Node>;
	/** Top-level functions and variables by lower-case name, with their (result) types. */
	readonly functions: Map<string, VbaType | null>;
	readonly variables: Map<string, VbaType>;
	/** Named exports that other translated files can use in a Const declaration. */
	readonly publicConstants: Set<string>;
	readonly cls: ClassInfo | null;
}

const lower = (s: string): string => s.toLowerCase();

/** A type alias VBA reads as a user-defined type: an object type of fields only. */
const isRecordAlias = (d: B.TSTypeAliasDeclaration): boolean =>
	d.typeAnnotation.type === 'TSTypeLiteral' &&
	d.typeAnnotation.members.length > 0 &&
	d.typeAnnotation.members.every((m) => m.type === 'TSPropertySignature');

/** The type of a variable as other modules see it. */
const shared = (t: VbaType, handwritten: boolean): VbaType => (handwritten ? heldArray(t) : t);

/** The type of an enum that is one public constant per member, by what its members hold. */
const CONSTANTS = { text: typeNamed('String'), number: typeNamed('Double'), mixed: VARIANT };

/** The constants of such an enum. */
interface ConstantEnum {
	readonly type: VbaType;
	readonly names: ReadonlyMap<string, string>;
}

/** A class on the helpers' `VbForm` is a form module. */
const extendsForm = (d: B.ClassDeclaration): boolean =>
	d.superClass?.type === 'Identifier' && d.superClass.name === 'VbForm';

/** A date: as a number it is not what VBA makes of it. */
const isDate = (t: VbaType | null): t is VbaType =>
	t?.name === 'Date' && !t.array && !t.list && !t.missing && !t.undef;

export class ProgramInfo implements TypeNames {
	/** Each module, in file order (a file's split classes after its own module). */
	readonly files: ModuleInfo[] = [];
	/** The modules by lower-case name (the first file of a name, when two share one). */
	readonly modules = new Map<string, ModuleInfo>();
	readonly classes = new Map<string, ClassInfo>();
	/** User-defined types (interfaces and object type aliases) and enums by lower-case name. */
	readonly records = new Set<string>();
	/** The fields of each user-defined type (none when two types share the name). */
	private readonly fields = new Map<string, readonly B.Node[]>();
	readonly enums = new Map<string, readonly string[]>();
	/** Enums of strings, written as one constant per member: enum -> member -> constant name. */
	readonly constantEnums = new Map<string, ConstantEnum>();
	/** The standard module each enum is in, which `Module.Color.Red` names; none for a class's. */
	readonly enumModules = new Map<string, string>();
	/** The factories of records, as `module.newPoint`, the module in lower case. */
	readonly factories = new Set<string>();
	/** How many enums declare each member name (a bare member is ambiguous past one). */
	readonly enumMembers = new Map<string, number>();
	/** Type aliases that stand for another type (`type Id = number`), by lower-case name. */
	private readonly aliases = new Map<string, B.TSType>();
	private readonly generics = new Map<string, Generic>();
	/** The classes of libraries that aliases stand for, by lower-case name. */
	private readonly libraries = new Map<string, string>();
	/** What the classes of the program say they implement. */
	private readonly implemented = new Set<string>();
	private readonly classNames = new Set<string>();
	/** Set where the writers find that VBScript.RegExp will not do: the program is written again. */
	needsOwnRegexps = false;
	/** The keys the objects of hand-written files have. */
	readonly keys: KeyNames;
	/** The types of hand-written files, read before they are written. */
	readonly statics: StaticTypes;
	private nulls: NullNames | null = null;
	/** What the modules of hand-written files use of each other's variables. */
	readonly uses: ModuleUses;
	private readonly bases: Bases;
	/** The interfaces that say less than the classes that implement them. */
	private readonly wide: ReadonlySet<string>;
	/** Where the rest parameter of each function with one is (me-arguments.ts). */
	readonly restAt = new Map<string, number>();
	/** The classes that extend Map, Set or Array, and hold one. */
	readonly collections: Collections;
	/** The class of errors that are objects, in a program that has them. */
	readonly errorClass: string | null;
	/** Those of the errors that JavaScript itself throws. */
	readonly errorKinds: NonNullable<Desugared['errorKinds']>;
	/** What the program adds to plain errors: another error may not have it. */
	readonly errorDetails: ReadonlySet<string>;
	/** The files of plain JavaScript. */
	readonly untyped: ReadonlySet<B.Program>;
	readonly syntaxError: string | null;
	readonly regexps: RegexpForms;
	/** Whether objects may have whole numbers as keys, which TypeScript lists first. */
	readonly wholeKeys: boolean;
	/** The class that arrays with two names live in. */
	readonly list: string | null;

	constructor(
		files: readonly { readonly fileName: string; readonly source: TsSource }[],
		private readonly helpersModule: string,
		found: Partial<Desugared> = {},
	) {
		this.bases = found.bases ?? new Map();
		this.collections = found.collections ?? new Map();
		this.errorClass = found.errorClass ?? null;
		this.errorKinds = found.errorKinds ?? {};
		this.errorDetails = found.errorDetails ?? new Set();
		this.untyped = found.untyped ?? new Set();
		this.syntaxError = found.syntaxError ?? null;
		this.regexps = found.regexps ?? {};
		this.list = found.list ?? null;
		this.wide = wideInterfaces(
			files.flatMap(({ source }) =>
				source.program && !fileHeader(source, helpersModule).translated ? [source.program] : [],
			),
		);
		for (const { source } of files) if (source.program) restPlaces(source.program, this.restAt);
		// Pass 1: the names of classes, records and enums, which the types below depend on.
		for (const f of files) {
			const handwritten = !fileHeader(f.source, helpersModule).translated;
			for (const s of f.source.program?.body ?? []) this.name(s, handwritten);
		}
		for (const f of files)
			if (!fileHeader(f.source, helpersModule).translated) this.localTypes(f.source.program);
		// Pass 2: each module.
		files.forEach((f, i) => {
			for (const info of this.module(f.fileName, f.source, i)) {
				this.files.push(info);
				if (this.modules.has(lower(info.name))) continue;
				this.modules.set(lower(info.name), info);
				if (info.cls) this.classes.set(lower(info.cls.name), info.cls);
			}
		});
		this.uses = new ModuleUses(this.files);
		const byHand = this.files.filter((m) => m.handwritten).map((m) => m.source.program);
		this.keys = new KeyNames([...new Set(byHand)], this.classes, this.untyped);
		this.open(files.flatMap(({ source: { program: p } }) => (p && this.untyped.has(p) ? [p] : [])));
		this.statics = new StaticTypes(
			this,
			[...new Set(byHand)].filter((p) => !!p),
		);
		for (const m of this.files) if (m.handwritten) this.infer(m);
		this.wholeKeys = hasWholeKeys(
			[...new Set(byHand)].filter((p) => !!p),
			this.statics,
		);
	}

	/** The names that may hold null or an object, which VBA compares with no text. */
	get nullNames(): NullNames {
		const all = this.files.flatMap(({ handwritten, source: { program: p } }) =>
			handwritten && p ? [p] : [],
		);
		this.nulls ??= new NullNames([...new Set(all)]);
		return this.nulls;
	}

	/** Makes a Variant of each variable of plain JavaScript that gets several kinds of value. */
	private open(programs: readonly B.Program[]): void {
		if (!programs.length) return;
		const found = new Set<B.Node>(openVariables(programs, new StaticTypes(this, programs)));
		for (const m of found.size ? this.files : [])
			for (const s of m.source.program?.body ?? []) {
				const d = declarationOf(s);
				for (const { id } of d.type === 'VariableDeclaration' ? d.declarations : [])
					if (id.type === 'Identifier' && found.has(id)) m.variables.set(lower(id.name), VARIANT);
			}
	}

	/** Adds what functions, methods and variables without an annotation give, for objects. */
	private infer(m: ModuleInfo): void {
		for (const s of m.source.program?.body ?? []) {
			const d = declarationOf(s);
			if (d.type === 'FunctionDeclaration' && d.id && m.functions.get(lower(d.id.name)) === null) {
				const t = d.returnType ? null : this.statics.result(d);
				if (isStructured(t) || isDate(t)) m.functions.set(lower(d.id.name), t);
			}
			if (d.type === 'VariableDeclaration')
				for (const v of d.declarations) {
					if (v.id.type !== 'Identifier' || v.id.typeAnnotation || !v.init) continue;
					const known = m.variables.get(lower(v.id.name));
					// (Only the static types tell what the functions of an object give.)
					const isOpen = !!known && (isPlain(known) || known.dict === 'record');
					const t = isOpen ? this.statics.of(v.init) : null;
					// (VBA refuses `Set x = m.rate` where `rate` is declared As Double.)
					const isScalar =
						known?.name === 'Variant' &&
						!!t &&
						!t.nullable &&
						/^(?:Double|String|Boolean)$/.test(t.name);
					if (isStructured(t) || isScalar) m.variables.set(lower(v.id.name), t as VbaType);
				}
			if (d.type !== 'ClassDeclaration' || !d.id) continue;
			const members = this.classes.get(lower(d.id.name))?.members;
			for (const f of d.body.body) {
				if (f.type !== 'ClassMethod' || f.computed || f.key.type !== 'Identifier') continue;
				const known = members?.get(lower(f.key.name));
				if (!known || known.type || f.returnType || f.kind === 'set') continue;
				const t = this.statics.result(f);
				if (isStructured(t) || isDate(t)) members?.set(lower(f.key.name), { ...known, type: t });
			}
		}
	}

	/**
	 * Registers what a top-level declaration names. In a hand-written file an object type (an
	 * interface of fields, an object type alias) is the Dictionary its object literals become, not
	 * a user-defined type: a `Type` cannot go in a Variant array or be built from a literal.
	 */
	private name(s: B.Statement, handwritten: boolean): void {
		const d = declarationOf(s);
		if (d.type === 'ClassDeclaration' && d.id) {
			this.classNames.add(lower(d.id.name));
			for (const i of handwritten ? (d.implements ?? []) : [])
				if (i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier')
					this.implemented.add(lower(i.expression.name));
		}
		if (d.type === 'TSInterfaceDeclaration' || d.type === 'TSTypeAliasDeclaration') {
			const { generic } = d as Generics;
			// (One with methods is a class.)
			const isClass = d.type === 'TSInterfaceDeclaration' && isMethodInterface(d);
			if (generic && !isClass) this.generics.set(lower(d.id.name), generic);
		}
		if (d.type === 'TSInterfaceDeclaration') {
			if (isMethodInterface(d)) this.classNames.add(lower(d.id.name));
			else if (handwritten) this.aliases.set(lower(d.id.name), asType(d));
			else this.record(d.id.name, d.body.body);
		}
		if (d.type === 'TSTypeAliasDeclaration') {
			const t = d.typeAnnotation;
			if (handwritten) this.aliases.set(lower(d.id.name), t);
			else if (isRecordAlias(d)) this.record(d.id.name, (t as B.TSTypeLiteral).members);
			// `type Range = VbObject`: the translator's host classes keep their own name.
			else if (t.type === 'TSTypeReference') this.libraryType(d.id.name, t);
			else this.aliases.set(lower(d.id.name), t);
		}
		if (d.type === 'TSEnumDeclaration') {
			const members = d.members.map((m) => (m.id.type === 'Identifier' ? m.id.name : m.id.value));
			const kind = constantKind(d);
			if (kind) {
				const constants = new Map<string, string>();
				for (const m of members) constants.set(m, `${d.id.name}_${m}`);
				this.constantEnums.set(lower(d.id.name), { type: CONSTANTS[kind], names: constants });
				return;
			}
			this.records.add(lower(d.id.name));
			this.enums.set(lower(d.id.name), members);
			for (const m of members)
				this.enumMembers.set(lower(m), (this.enumMembers.get(lower(m)) ?? 0) + 1);
		}
	}

	/** Whether the name of a type is that of an enum, also of one that hides a VBA function: `Day`. */
	isEnum(type: string): boolean {
		return this.enums.has(lower(withoutMarks(type)));
	}

	/** `type DAO_Recordset = VbObject<'DAO.Recordset'>`, or `type VbMsgBoxResult = Long`, an Enum. */
	private libraryType(name: string, t: B.TSTypeReference): void {
		if (t.typeName.type === 'Identifier' && t.typeName.name === 'Long') {
			this.records.add(lower(name));
			if (!this.enums.has(lower(name))) this.enums.set(lower(name), []);
			return;
		}
		this.classNames.add(lower(name));
		const [cls] = t.typeParameters?.params ?? [];
		if (cls?.type !== 'TSLiteralType' || cls.literal.type !== 'StringLiteral') return;
		const parts = cls.literal.value.split('.');
		if (parts.some(vbaNameProblem)) return;
		this.libraries.set(lower(name), parts.map((part, i) => vbaName(part, i > 0)).join('.'));
	}

	/** The types that functions declare, where the name stands for one of them only. */
	private localTypes(program: B.Program | null | undefined): void {
		const local = new Map<string, B.TSType | null>();
		const top = new Set<B.Node>((program?.body ?? []).map(declarationOf));
		const isType = (n: B.Node): n is B.TSInterfaceDeclaration | B.TSTypeAliasDeclaration =>
			n.type === 'TSInterfaceDeclaration' || n.type === 'TSTypeAliasDeclaration';
		for (const d of find(program, isType)) {
			const key = lower(d.id.name);
			if (top.has(d) || (d.type === 'TSInterfaceDeclaration' && isMethodInterface(d))) continue;
			local.set(key, local.has(key) ? null : asType(d));
		}
		for (const [key, type] of local)
			if (!this.aliases.has(key) && !this.classNames.has(key) && !this.records.has(key))
				this.aliases.set(key, type ?? ({ type: 'TSAnyKeyword' } as B.TSAnyKeyword));
	}

	private record(name: string, fields: readonly B.Node[]): void {
		this.fields.set(lower(name), this.records.has(lower(name)) ? [] : fields);
		this.records.add(lower(name));
	}

	/** The type of a field of a user-defined type. */
	fieldType(record: string, field: string): VbaType | null {
		for (const m of this.fields.get(lower(record)) ?? []) {
			if (m.type !== 'TSPropertySignature' || m.key.type !== 'Identifier') continue;
			if (lower(m.key.name) !== lower(field)) continue;
			return this.typeOf(m.typeAnnotation?.typeAnnotation as B.TSType | undefined);
		}
		return null;
	}

	/** What the functions of the program do (worked out when first asked for). */
	get functions(): ProgramFunctions {
		this.does ??= new ProgramFunctions(this);
		return this.does;
	}

	private does: ProgramFunctions | null = null;

	/** The declaration of a class of the program, by name. */
	classDeclaration(name: string): B.ClassDeclaration | null {
		for (const m of this.files) {
			for (const st of m.source.program?.body ?? []) {
				const d = declarationOf(st);
				if (d.type === 'ClassDeclaration' && d.id && lower(d.id.name) === lower(name)) return d;
			}
		}
		return null;
	}

	/** Whether an object of the program may say itself what it is as text. */
	get hasToString(): boolean {
		return [...this.classes.values()].some((c) => c.members.has('tostring'));
	}

	isClass(name: string): boolean {
		return this.classNames.has(lower(name)) || !this.records.has(lower(name));
	}

	isBase(name: string): boolean {
		return this.bases.has(lower(name)) || this.wide.has(lower(name));
	}

	/** The function a name stands for in a hand-written file. */
	functionDeclaration(name: string): B.FunctionDeclaration | null {
		for (const m of this.files) {
			if (!m.handwritten) continue;
			for (const st of m.source.program?.body ?? []) {
				const d = declarationOf(st);
				if (d.type === 'FunctionDeclaration' && d.id?.name === name) return d;
			}
		}
		return null;
	}

	/** The classes that extend a collection. */
	collectionClasses(kind: CollectionKind): readonly string[] {
		const held = [...this.collections].filter(([, c]) => c.kind === kind);
		return held.map(([name]) => this.classes.get(name)?.name ?? name);
	}

	/** The classes `x instanceof name` is true of. */
	classesOf(name: string): readonly string[] {
		return [name, ...(this.bases.get(lower(name)) ?? [])];
	}

	isRecordOrEnum(name: string): boolean {
		return this.records.has(lower(name));
	}

	constantEnum(name: string): VbaType | null {
		return this.constantEnums.get(lower(name))?.type ?? null;
	}

	alias(name: string): B.TSType | null {
		return this.aliases.get(lower(name)) ?? null;
	}

	generic(name: string): Generic | null {
		return this.generics.get(lower(name)) ?? null;
	}

	libraryClass(name: string): string | null {
		return this.libraries.get(lower(name)) ?? null;
	}

	isImplemented(name: string): boolean {
		return this.implemented.has(lower(name)) && this.aliases.has(lower(name));
	}

	/** The class of an object, with the type arguments it was given. */
	classOf(t: VbaType | null): ClassInfo | null {
		const cls = t?.object || t?.base ? this.classes.get(lower(t.base ?? t.name)) : undefined;
		if (!cls?.said || !t?.args) return cls ?? null;
		let known = this.applied.get(t.args);
		if (!known) {
			known = appliedClass(cls, t.args, this);
			this.applied.set(t.args, known);
		}
		return known;
	}

	private readonly applied = new WeakMap<readonly B.TSType[], ClassInfo>();

	/** The same type, of a Variant that need not hold the object. */
	inVariant(t: VbaType): VbaType {
		return heldInVariant(t, (name) => this.classes.has(lower(name)));
	}

	/** The type of a TypeScript annotation (Variant when absent or unsupported). */
	typeOf(t: B.TSType | null | undefined): VbaType | null {
		return vbaTypeOf(t, this).type;
	}

	private module(fileName: string, source: TsSource, file: number): ModuleInfo[] {
		const head = fileHeader(source, this.helpersModule);
		const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
		const name = head.name ?? base;
		const functions = new Map<string, VbaType | null>();
		const variables = new Map<string, VbaType>();
		const publicConstants = new Set<string>();
		// The translator marks its output with `// @vba` lines (Option Explicit, the module's
		// attributes); a file without one is hand-written TypeScript.
		const handwritten = !head.translated;
		const classes: B.ClassDeclaration[] = [];
		const interfaces: B.TSInterfaceDeclaration[] = [];
		let others = false;
		const body = source.program?.body ?? [];
		for (const s of body) {
			const d = declarationOf(s);
			if (d.type === 'FunctionDeclaration' && d.id) {
				functions.set(lower(d.id.name), this.returnType(d.returnType));
				// A class module can declare a record, whose factory says nothing in VBA.
				const record = factoryRecord(d);
				if (record) this.factories.add(`${lower(name)}.${d.id.name}`);
				others ||= !record;
			} else if (d.type === 'VariableDeclaration') {
				for (const v of d.declarations) {
					if (v.id.type !== 'Identifier') continue;
					const t =
						v.id.typeAnnotation?.type === 'TSTypeAnnotation'
							? v.id.typeAnnotation.typeAnnotation
							: null;
					const type =
						this.typeOf(t) && t
							? shared(this.typeOf(t) ?? VARIANT, handwritten)
							: ((handwritten ? initialType(v.init, this) : null) ?? VARIANT);
					variables.set(lower(v.id.name), type);
					if (
						s.type === 'ExportNamedDeclaration' &&
						d.kind === 'const' &&
						!type.ref &&
						!type.object &&
						!type.array
					)
						publicConstants.add(v.id.name);
				}
				others = true;
			} else if (d.type === 'TSEnumDeclaration' && !head.isClass) {
				this.enumModules.set(lower(d.id.name), name);
				// A class module cannot have the public constants that a string enum is.
				others ||= handwritten && constantKind(d) !== null;
			}
			if (d.type === 'ClassDeclaration' && d.id) classes.push(d);
			else if (d.type === 'TSInterfaceDeclaration' && isMethodInterface(d)) interfaces.push(d);
		}
		const common = { source, file, handwritten, publicConstants };
		// A file that holds one class and nothing else is that class's module.
		const lone =
			classes.length === 1 &&
			interfaces.length === 0 &&
			!others &&
			(head.name === null || lower(classes[0]?.id?.name ?? '') === lower(name));
		if (head.isClass || lone) {
			const cls = classes.find((c) => lower(c.id?.name ?? '') === lower(name)) ?? classes[0];
			const rest = new Set<B.Node>(classes.filter((c) => c !== cls));
			const own: ModuleInfo = {
				...common,
				name: lone && head.name === null ? (cls?.id?.name ?? name) : name,
				kind: head.isForm || (cls && extendsForm(cls)) ? 'form' : 'class',
				comments: this.outside(source, rest),
				only: null,
				split: rest,
				functions,
				variables,
				cls: cls ? classInfoOf(cls, this, handwritten) : null,
			};
			return [own, ...this.splits(source, [...rest] as B.ClassDeclaration[], [], common)];
		}
		const split = new Set<B.Node>([...classes, ...interfaces]);
		const own: ModuleInfo = {
			...common,
			name,
			kind: head.isDocument ? 'document' : 'standard',
			comments: this.outside(source, split),
			only: null,
			split,
			functions,
			variables,
			cls: null,
		};
		const splits = this.splits(source, classes, interfaces, common);
		// A file of classes alone gives only their modules; VBA has nothing for the types beside them.
		const isNothing = handwritten
			? /^(?:ImportDeclaration|EmptyStatement|TSInterfaceDeclaration|TSTypeAliasDeclaration)$/
			: /^(?:ImportDeclaration|EmptyStatement)$/;
		const hasOwn = body.some((s) => {
			const d = declarationOf(s);
			return !isNothing.test(d.type) && !split.has(d);
		});
		return hasOwn || splits.length === 0 ? [own, ...splits] : splits;
	}

	/** The class modules split out of a file. */
	private splits(
		source: TsSource,
		classes: readonly B.ClassDeclaration[],
		interfaces: readonly B.TSInterfaceDeclaration[],
		common: { source: TsSource; file: number; handwritten: boolean },
	): ModuleInfo[] {
		return [...classes, ...interfaces].map((d) => ({
			...common,
			name: d.id?.name ?? 'Class',
			kind: 'class' as const,
			comments: this.inside(source, d),
			only: d,
			split: new Set<B.Node>(),
			functions: new Map(),
			variables: new Map(),
			publicConstants: new Set(),
			cls: classInfoOf(d, this, common.handwritten),
		}));
	}

	/** The span of lines a split declaration owns: from after the statement before it. */
	private lines(source: TsSource, d: B.Node): { start: number; end: number } {
		const body = source.program?.body ?? [];
		const i = body.findIndex((s) => s === d || declarationOf(s) === d);
		const prev = i > 0 ? body[i - 1] : undefined;
		return { start: (prev?.loc?.end.line ?? 0) + 1, end: d.loc?.end.line ?? 0 };
	}

	private inside(source: TsSource, d: B.Node): B.Comment[] {
		const { start, end } = this.lines(source, d);
		return source.comments.filter((c) => {
			const line = c.loc?.start.line ?? 0;
			return line >= start && line <= end;
		});
	}

	private outside(source: TsSource, split: ReadonlySet<B.Node>): B.Comment[] {
		const ranges = [...split].map((d) => this.lines(source, d));
		return source.comments.filter((c) => {
			const line = c.loc?.start.line ?? 0;
			return !ranges.some((r) => line >= r.start && line <= r.end);
		});
	}

	private returnType(
		t: B.TSTypeAnnotation | B.TypeAnnotation | B.Noop | null | undefined,
	): VbaType | null {
		return t?.type === 'TSTypeAnnotation' ? this.typeOf(t.typeAnnotation) : null;
	}
}
