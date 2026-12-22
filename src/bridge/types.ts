// How each VBA type is spelled in translated TypeScript, and back. The translator writes these
// spellings, the reverse translator reads them, and the helpers export the type aliases, so the
// three agree on one table.

/** The VBA scalar and special type names, as written after `As`. */
export type VbaTypeName =
	| 'Boolean'
	| 'Byte'
	| 'Integer'
	| 'Long'
	| 'LongLong'
	| 'LongPtr'
	| 'Single'
	| 'Double'
	| 'Currency'
	| 'Decimal'
	| 'Date'
	| 'String'
	| 'Variant'
	| 'Object';

/** One row of the table: the TypeScript type and the expression that initialises a variable. */
export interface TypeSpelling {
	/** The VBA type name. */
	readonly vba: VbaTypeName;
	/** The TypeScript type: a native type or a helpers type alias. */
	readonly ts: string;
	/** The initial value of a variable of the type, as TypeScript; null when none is written. */
	readonly init: string | null;
	/** The helpers export the spelling needs (the alias or the initial value), if any. */
	readonly imports: readonly string[];
}

const number = (vba: VbaTypeName): TypeSpelling => ({
	vba,
	ts: vba,
	init: '0',
	imports: [vba],
});

/** VBA type -> TypeScript spelling. Numbers keep their VBA name as a `number` alias. */
export const TYPE_SPELLINGS: Readonly<Record<VbaTypeName, TypeSpelling>> = {
	Boolean: { vba: 'Boolean', ts: 'boolean', init: 'false', imports: [] },
	Byte: number('Byte'),
	Integer: number('Integer'),
	Long: number('Long'),
	LongLong: number('LongLong'),
	LongPtr: number('LongPtr'),
	Single: number('Single'),
	Double: number('Double'),
	Currency: number('Currency'),
	Decimal: number('Decimal'),
	Date: { vba: 'Date', ts: 'VbDate', init: 'ZeroDate', imports: ['VbDate', 'ZeroDate'] },
	String: { vba: 'String', ts: 'string', init: "''", imports: [] },
	Variant: { vba: 'Variant', ts: 'Variant', init: null, imports: ['Variant'] },
	Object: { vba: 'Object', ts: 'VbObject', init: 'Nothing', imports: ['VbObject', 'Nothing'] },
};

/** TypeScript type spelling -> VBA type, for the reverse translator (aliases and native types). */
export const VBA_TYPE_OF_TS: Readonly<Record<string, VbaTypeName>> = {
	...Object.fromEntries(Object.values(TYPE_SPELLINGS).map((s) => [s.ts, s.vba])),
	number: 'Double',
	bigint: 'LongLong',
	any: 'Variant',
	unknown: 'Variant',
	object: 'Object',
	Date: 'Date',
	NullableString: 'String',
};

/** The numeric VBA types whose values are whole numbers. */
export const INTEGER_TYPES: ReadonlySet<string> = new Set([
	'Byte',
	'Integer',
	'Long',
	'LongLong',
	'LongPtr',
]);

/** The numeric VBA types. */
export const NUMERIC_TYPES: ReadonlySet<string> = new Set([
	...INTEGER_TYPES,
	'Single',
	'Double',
	'Currency',
	'Decimal',
]);
