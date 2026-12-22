// VBA static types (from the binder) as TypeScript: the type annotation, the value a variable
// starts with, and the coarse category the operators choose by.
import type {
	ArrayBound,
	Parameter,
	ProcedureDeclaration,
	VariableDeclarator,
} from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';
import { progId } from '../bridge/library-classes';
import { fixedStringAlias, validFixedStringWidth } from '../bridge/fixed-string';
import { tsName } from '../bridge/identifiers';
import { TYPE_SPELLINGS, type VbaTypeName } from '../bridge/types';
import { call, id, lit, str, type Expr } from '../ts/ast';
import type { ProgramNames } from './generated';
import type { ImportSet } from './imports';
import { enumLiteral } from './enums';
import type { ExpressionTranslator } from './expressions';

/** MS-VBAL 5.2.3.1.4: an integer or the simple name of a declared constant. */
export function fixedWidth(bound: BoundProgram, t: StaticType): number | string | undefined {
	if (t.kind !== 'scalar' || t.name !== 'String') return undefined;
	const length = t.fixedLength;
	if (length?.kind === 'Name' && bound.binding(length)?.kind === 'const') return length.name.name;
	return length?.kind === 'NumberLiteral' &&
		/^[1-9]\d*$/.test(length.text) &&
		validFixedStringWidth(length.value)
		? length.value
		: undefined;
}

/** Preserve the bound symbol (including imports or renamed locals), with Long coercion. */
export function widthExpression(x: ExpressionTranslator, t: StaticType): Expr | undefined {
	const width = fixedWidth(x.ctx.bound, t);
	if (typeof width === 'number') return lit(String(width));
	if (width === undefined || t.kind !== 'scalar' || !t.fixedLength) return;
	return x.width(t.fixedLength);
}

/** What the operators need to know about a value's type. */
export type Category =
	| 'int'
	| 'float'
	| 'string'
	| 'boolean'
	| 'date'
	| 'variant'
	| 'object'
	| 'array'
	| 'udt';

const INT = new Set(['Byte', 'Integer', 'Long', 'LongLong', 'LongPtr']);

export const isByteArray = (t: StaticType): boolean =>
	t.kind === 'array' && t.element.kind === 'scalar' && t.element.name === 'Byte';

export function categoryOf(t: StaticType): Category {
	switch (t.kind) {
		case 'scalar':
			if (INT.has(t.name)) return 'int';
			if (t.name === 'String') return 'string';
			if (t.name === 'Boolean') return 'boolean';
			if (t.name === 'Date') return 'date';
			return 'float';
		case 'object':
			return 'object';
		case 'array':
			return 'array';
		case 'udt':
			return 'udt';
		default:
			return 'variant';
	}
}

/** Whether the category is a number JavaScript arithmetic handles. */
export const isNumber = (c: Category): boolean => c === 'int' || c === 'float';

/** Translates the binder's types for one module, recording the imports they need. */
export class TypeMapper {
	/** Host classes named in `As` clauses (`Range`), declared as aliases of `VbObject`. */
	readonly hostTypes = new Set<string>();
	readonly fixedStringAliases = new Set<string>();

	constructor(
		private readonly bound: BoundProgram,
		private readonly module: string,
		private readonly imports: ImportSet,
		private readonly names: ProgramNames,
	) {}

	/** A name another module declares (a VBA name), imported when it is not this module. */
	private declared(name: string, owner: string, onlyType = false): string {
		return this.declaredTs(tsName(name), owner, onlyType);
	}

	/** The same for a TypeScript name as the owner writes it. */
	private declaredTs(ts: string, owner: string, onlyType = false): string {
		if (owner.toLowerCase() !== this.module.toLowerCase()) {
			const name = this.imports.fromModule(owner, ts, false, onlyType);
			if (name.kind === 'member' && name.object.kind === 'id') return `${name.object.name}.${ts}`;
		}
		return ts;
	}

	private enumOwner(name: string): string | undefined {
		for (const m of this.bound.modules) {
			const e = m.enums.find((x) => x.name.toLowerCase() === name.toLowerCase());
			if (e) return m.name;
		}
		return undefined;
	}

	/** Keep the spelling of a scalar declaration while exposing its actual type to TypeScript. */
	declaration(
		t: StaticType,
		decl: VariableDeclarator | Parameter | ProcedureDeclaration | null,
	): string {
		const type = this.ts(t);
		if (!decl || t.kind !== 'scalar' || t.enumName !== null) return type;
		if (decl.kind === 'ProcedureDeclaration' ? decl.returnType : decl.asClause) return type;
		const style = decl.name.suffix ? 'VbaSuffix' : 'VbaDefType';
		return this.imports.isTaken(style) ? type : `${this.imports.type(style)}<${type}>`;
	}

	/** The TypeScript type of a VBA type. */
	ts(t: StaticType): string {
		switch (t.kind) {
			case 'variant':
				return this.imports.type('Variant');
			case 'scalar': {
				if (t.enumName !== null) {
					const owner = this.enumOwner(t.enumName);
					return owner ? this.declared(t.enumName, owner) : this.imports.type('Long');
				}
				const width = fixedWidth(this.bound, t);
				if (width !== undefined) {
					const alias = fixedStringAlias(width);
					this.fixedStringAliases.add(alias);
					return alias;
				}
				const spelling = TYPE_SPELLINGS[t.name as VbaTypeName];
				for (const name of spelling.imports) if (name === spelling.ts) this.imports.type(name);
				return spelling.ts;
			}
			case 'object':
				return this.objectType(t.className, t.classModule);
			case 'udt':
				return this.declared(t.udt.name, t.udt.module, true);
			case 'array': {
				const element = this.ts(t.element);
				const wrapped = element.includes('|') ? `(${element})` : element;
				return `${wrapped}${'[]'.repeat(Math.max(1, t.rank ?? 1))}`;
			}
		}
	}

	private objectType(className: string | null, classModule: string | null): string {
		if (className === null) return this.imports.type('VbObject');
		if (classModule !== null) return this.declared(classModule, classModule);
		if (className.toLowerCase() === 'collection') {
			this.imports.helper('Collection');
			return 'Collection';
		}
		const name = className.split('.').at(-1) as string;
		this.imports.type('VbObject');
		this.hostTypes.add(name);
		return tsName(name);
	}

	/** The element type `newArray` takes: a VBA type name, or a UDT factory. */
	elementSpec(t: StaticType): Expr {
		switch (t.kind) {
			case 'scalar':
				return str(t.enumName !== null ? 'Long' : t.name);
			case 'object':
				return str('Object');
			case 'udt':
				return this.factory(t.udt.name, t.udt.module);
			default:
				return str('Variant');
		}
	}

	/** The factory that makes a new value of a user-defined type (`newPoint`). */
	factory(udt: string, owner: string): Expr {
		return id(this.declaredTs(this.names.of(owner).factory(tsName(udt)), owner));
	}

	/**
	 * The value a variable of type `t` starts with; undefined for Variant (Empty). `bounds` are a
	 * fixed array's declared bounds; `base` the module's Option Base.
	 */
	initial(
		x: ExpressionTranslator,
		t: StaticType,
		bounds: readonly Expr[][] | null,
		isNew: boolean,
	): Expr | undefined {
		switch (t.kind) {
			case 'variant':
				return undefined;
			case 'scalar': {
				if (t.enumName !== null) return enumLiteral(this.bound, this, lit('0'), t);
				const width = widthExpression(x, t);
				if (width !== undefined) return call(this.imports.helper('fixedString'), [width]);
				const spelling = TYPE_SPELLINGS[t.name as VbaTypeName];
				if (spelling.init === null) return undefined;
				if (/^[A-Z]/.test(spelling.init)) return this.imports.helper(spelling.init);
				return spelling.init.startsWith("'") ? str('') : lit(spelling.init);
			}
			case 'object':
				if (isNew && t.classModule !== null) {
					const callee =
						t.classModule.toLowerCase() === this.module.toLowerCase()
							? id(tsName(t.classModule))
							: this.imports.fromModule(t.classModule, tsName(t.classModule));
					return { kind: 'new', callee, args: [] };
				}
				if (isNew && t.className?.toLowerCase() === 'collection') {
					return { kind: 'new', callee: this.imports.helper('Collection'), args: [] };
				}
				if (isNew && t.className !== null)
					return call(this.imports.helper('CreateObject'), [str(progId(t.className))]);
				return this.imports.helper('Nothing');
			case 'udt':
				return call(this.factory(t.udt.name, t.udt.module));
			case 'array': {
				const dims = (bounds ?? []).map((b) =>
					b.length === 1 ? (b[0] as Expr) : ({ kind: 'array', items: b } as Expr),
				);
				const width = widthExpression(x, t.element);
				if (width !== undefined)
					return call(this.imports.helper('newFixedStringArray'), [width, ...dims]);
				if (isNew && t.element.kind === 'object') {
					const create = this.initial(x, t.element, null, true);
					if (create && create.kind !== 'id')
						return call(this.imports.helper('newObjectArray'), [
							{ kind: 'arrow', params: [], body: create },
							...dims,
						]);
				}
				return call(this.imports.helper('newArray'), [this.elementSpec(t.element), ...dims]);
			}
		}
	}
}

/** Bounds as written, for `initial`: `[upper]` or `[lower, upper]` per dimension. */
export type BoundExprs = (bounds: readonly ArrayBound[]) => Expr[][];
