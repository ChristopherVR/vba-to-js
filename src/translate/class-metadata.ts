// What a translated class says about its members for code that finds them at run time (through a
// Variant or an Object): the declared names of indexed properties, their parameters and types, how
// a store converts, the default member, and what only an interface or the project may reach.
import {
	VARIANT,
	type BoundProcedure,
	type PropertyGroup,
	type StaticType,
} from 'vba-interpreter/semantic';
import {
	DEFAULT_GET,
	FIELD_MEMBER,
	NO_RESULT,
	DEFAULT_LET,
	DEFAULT_SET,
	DISPATCH_PREFIX,
	FRIEND_METADATA,
	INTERFACE_MEMBERS,
	MEMBER_CLASSES,
	NEW_ENUM,
	PUBLIC_FIELDS,
	RESULT_TYPES,
	STORED_FIELD,
	STORED_MEMBERS,
	STORED_OBJECT,
	WATCHED_FIELDS,
} from '../bridge/names';
import { NUMERIC_TYPES } from '../bridge/types';
import { call, id, str, type ClassMember, type Expr } from '../ts/ast';
import { declaredClasses } from './coerce';
import type { ModuleContext } from './context';
import type { ExpressionTranslator } from './expressions';
import { markedMember } from '../order/default-members';
import { accessorForm, isWatched, lateName } from './members';

/** The type code of an object. */
const VT_OBJECT = 9;

/** Whether a store can leave out an index of a property (`cell(1) = x` with an optional column). */
const skipsIndex = (bp: BoundProcedure): boolean =>
	(bp.kind === 'PropertyLet' || bp.kind === 'PropertySet') &&
	bp.params.some((p) => p.optional || p.paramArray);

export class ClassMetadata {
	readonly friendMembers: string[] = [];
	readonly interfaceMembers = new Set<string>();
	private readonly dispatch = new Map<string, string>();
	private readonly classes = new Map<string, Expr[]>();

	constructor(
		private readonly ctx: ModuleContext,
		private readonly x: ExpressionTranslator,
	) {}

	/** Notes how a procedure is reached, written as `name`. */
	member(
		bp: BoundProcedure,
		group: PropertyGroup | undefined,
		member: string,
		kind: 'get' | 'set' | 'method',
	): void {
		const late = lateName(this.ctx.bound, bp);
		const name = (late ?? bp.name).toLowerCase();
		const isPublic = late !== undefined;
		if (
			group &&
			this.ctx.generated().qualified.has(group) &&
			isPublic &&
			(kind !== 'method' || group.method)
		) {
			// The interface class can itself be instantiated and accessed through Object.
			this.dispatch.set(`${DISPATCH_PREFIX}${kind === 'set' ? 'alias' : 'get'}:${name}`, member);
		}
		// `o.Items(1)` gives the arguments to what the property returns.
		if (kind === 'get' && isPublic && this.ctx.facts.late.callsName(name))
			this.dispatch.set(`${DISPATCH_PREFIX}params:${member.toLowerCase()}`, '');
		if (kind === 'method' && isPublic && bp.declaration.scope !== 'Friend') {
			// JavaScript method names alone don't describe indexed properties or Ref cells.
			if (bp.kind.startsWith('Property')) {
				const access = bp.kind.slice('Property'.length).toLowerCase();
				this.dispatch.set(`${DISPATCH_PREFIX}${access}:${name}`, member);
			}
			if (this.ctx.facts.late.members.has(bp) || this.isIndexed(bp) || skipsIndex(bp)) {
				const names = bp.params.map((p) => p.name + (p.paramArray ? '*' : p.optional ? '?' : ''));
				// What a Sub gives takes no arguments, which shows before it runs.
				if (bp.kind === 'Sub' && !names.length) names.push(NO_RESULT);
				this.dispatch.set(`${DISPATCH_PREFIX}params:${member.toLowerCase()}`, names.join(','));
			}
			if (bp.kind.startsWith('Property') || this.ctx.facts.late.members.has(bp)) {
				const types = bp.params.map((p) => this.takes(p.type));
				if (types.some(Boolean))
					this.dispatch.set(`${DISPATCH_PREFIX}types:${member.toLowerCase()}`, types.join(','));
				if (this.ctx.facts.late.members.has(bp) || this.ctx.facts.late.stores(name))
					bp.params.forEach((p, i) => this.accepts(`${member}:${i}`, p.type));
			}
			this.writableParameters(bp, member);
		} else if (this.ctx.isForm && bp.kind === 'Sub' && bp.name.includes('_')) {
			// The host object calls the module's event handlers, public or not.
			this.writableParameters(bp, member);
		}
	}

	/**
	 * Whether `cell(1)` gives a default member its argument in asynchronous code, where a Property
	 * Get without parameters is a method too and JavaScript counts no optional ones.
	 */
	private isIndexed(bp: BoundProcedure): boolean {
		return (
			this.ctx.options.async === true &&
			markedMember(this.ctx.module, 'defaultMember')?.group.reader === bp &&
			bp.params.length > 0 &&
			bp.params.every((p) => p.optional || p.paramArray)
		);
	}

	/** Notes the classes that late-bound code may give what `key` names, declared as `type`. */
	private accepts(key: string, type: StaticType): void {
		const classes = declaredClasses(this.x, type);
		if (classes.length) this.classes.set(key.toLowerCase(), classes);
	}

	/** The type code of a parameter that converts or checks what a late-bound call gives. */
	private takes(type: StaticType): number | '' {
		return type.kind === 'scalar' ? type.vt : type.kind === 'object' ? VT_OBJECT : '';
	}

	/** `readonly '@vba:events' = watchEvents(this, 'Source');`: see {@link isWatched}. */
	watchedFields(): ClassMember[] {
		const names = this.ctx.module.variables
			.filter(isWatched)
			.map((v) => str(this.ctx.valueName(v.name)));
		if (!names.length) return [];
		const init = call(this.x.helper('watchEvents'), [id('this'), ...names]);
		return [{ kind: 'field', name: WATCHED_FIELDS, readonly: true, init }];
	}

	/** How late-bound code stores into the public variables and the accessors it names. */
	private storedMembers(): string[] {
		const out: string[] = [];
		const { module, facts } = this.ctx;
		const vt = (t: StaticType): string => (t.kind === 'scalar' ? String(t.vt) : '');
		for (const v of module.variables)
			if (v.isPublic && facts.late.stores(v.name)) {
				const as = v.type.kind === 'object' ? STORED_OBJECT : STORED_FIELD + vt(v.type);
				out.push(`${v.name.toLowerCase()}=${as}`);
				this.accepts(v.name, v.type);
			}
		for (const group of module.groups.values()) {
			const setter = group.let ?? group.set;
			const name = setter && lateName(this.ctx.bound, setter);
			if (!setter || !name || !facts.late.stores(name)) continue;
			const form = accessorForm(group, setter, (n) => n, this.ctx.generated());
			if (form.style !== 'accessor') continue;
			const type = setter.params.at(-1)?.type ?? VARIANT;
			if (group.set) this.accepts(name, group.set.params.at(-1)?.type ?? VARIANT);
			out.push(`${name.toLowerCase()}=${group.let ? `let:${vt(type)}` : 'set'}`);
		}
		return out;
	}

	/** The members that late-bound code reads as a number of another type than Long. */
	private results(): string[] {
		const { module, facts } = this.ctx;
		const out: string[] = [];
		const add = (
			name: string,
			member: string,
			type: StaticType | undefined,
			nullable: boolean,
		): void => {
			if (type?.kind !== 'scalar' || type.name === 'Long' || type.enumName) return;
			if (nullable && facts.late.reads(name)) out.push(`${member.toLowerCase()}=8`);
			if (NUMERIC_TYPES.has(type.name) && facts.late.reads(name))
				out.push(`${member.toLowerCase()}=${type.vt}`);
		};
		for (const v of module.variables)
			if (v.isPublic) add(v.name, this.ctx.valueName(v.name), v.type, facts.nullText.has(v));
		for (const group of module.groups.values()) {
			const { reader } = group;
			const late = reader && lateName(this.ctx.bound, reader);
			if (!reader || !late) continue;
			const { name } = accessorForm(
				group,
				reader,
				(n) => this.ctx.valueName(n),
				this.ctx.generated(),
			);
			add(late, name, reader.returnType ?? undefined, facts.nullText.has(reader.result));
		}
		return out;
	}

	/** Keep the declared member names available through a Variant or Object reference. */
	members(): ClassMember[] {
		const defaultMember = markedMember(this.ctx.module, 'defaultMember')?.group;
		const newEnum = markedMember(this.ctx.module, 'newEnum')?.group;
		const fields: ClassMember[] = [];
		const stored = this.storedMembers();
		for (const v of this.ctx.module.variables)
			if (v.isPublic && this.ctx.facts.late.callsName(v.name))
				this.dispatch.set(
					`${DISPATCH_PREFIX}params:${this.ctx.valueName(v.name).toLowerCase()}`,
					FIELD_MEMBER,
				);
		const { name: own } = this.ctx.module;
		const properties = this.ctx.project.interfaceFields.get(own.toLowerCase()) ?? [];
		if (properties.length)
			this.dispatch.set(
				PUBLIC_FIELDS,
				properties
					.map(({ name, held, after, declaration }) =>
						[
							...[name, held, after].map((n) => (n === null ? '' : this.ctx.valueName(n))),
							declaration,
						].join(':'),
					)
					.join('\n'),
			);
		if (stored.length) this.dispatch.set(STORED_MEMBERS, stored.join(','));
		const results = this.results();
		if (results.length) this.dispatch.set(RESULT_TYPES, results.join(','));
		for (const [key, value] of this.dispatch) {
			fields.push({
				kind: 'field',
				name: key,
				static: true,
				readonly: true,
				init: str(value),
			});
		}
		if (this.classes.size) {
			const entries = [...this.classes].map(([name, items]) => ({
				name,
				value: { kind: 'array', items } as const,
			}));
			// Read when a member is used: the modules of two classes can import each other.
			const init: Expr = { kind: 'arrow', params: [], body: { kind: 'object', entries } };
			fields.push({ kind: 'field', name: MEMBER_CLASSES, static: true, readonly: true, init });
		}
		for (const v of this.ctx.module.variables)
			if (!v.isPublic && this.ctx.facts.late.reaches(v.name))
				this.interfaceMembers.add(this.ctx.valueName(v.name).toLowerCase());
		const marks = this.marks(defaultMember, newEnum);
		// What answers for an object without a name is found by the name its class gives.
		for (const [, name] of marks) this.interfaceMembers.delete(name.toLowerCase());
		if (this.interfaceMembers.size) {
			fields.push({
				kind: 'field',
				name: INTERFACE_MEMBERS,
				static: true,
				readonly: true,
				init: str([...this.interfaceMembers].join(',')),
			});
		}
		for (const [name, member] of marks)
			fields.push({ kind: 'field', name, static: true, readonly: true, init: str(member) });
		// A member that only has the name of a default member is none.
		const { module } = this.ctx;
		const named = (n: { name: string }) => /^(?:_default|value|item)$/i.test(n.name);
		if (!defaultMember && (module.variables.some(named) || [...module.groups.values()].some(named)))
			fields.push({
				kind: 'field',
				name: DEFAULT_GET,
				static: true,
				readonly: true,
				init: str(''),
			});
		if (this.friendMembers.length > 0)
			fields.push({
				kind: 'field',
				name: FRIEND_METADATA,
				static: true,
				readonly: true,
				init: { kind: 'array', items: this.friendMembers.map(str) },
			});
		return fields;
	}

	/** The names of the accessors of the default member and the enumerator. */
	private marks(
		byDefault: PropertyGroup | undefined,
		newEnum: PropertyGroup | undefined,
	): (readonly [string, string])[] {
		return (
			[
				[DEFAULT_GET, byDefault, 'get'],
				[DEFAULT_LET, byDefault, 'let'],
				[DEFAULT_SET, byDefault, 'set'],
				[NEW_ENUM, newEnum, 'get'],
			] as const
		).flatMap(([mark, group, access]) => {
			const proc = group?.forAccess(access);
			if (!group || !proc) return [];
			const names = (n: string): string => this.ctx.valueName(n);
			return [[mark, accessorForm(group, proc, names, this.ctx.generated()).name] as const];
		});
	}

	/** Which parameters take a cell, for a call that finds the method at run time. */
	private writableParameters(bp: BoundProcedure, name: string): void {
		const refs = bp.params.flatMap((p, i) =>
			this.ctx.facts.refParams.has(p)
				? [String(i)]
				: this.ctx.facts.writtenRests.has(p)
					? ['*']
					: [],
		);
		if (refs.length)
			this.dispatch.set(`${DISPATCH_PREFIX}ref:${name.toLowerCase()}`, refs.join(','));
	}
}
