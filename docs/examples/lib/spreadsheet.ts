// A miniature spreadsheet object model for the "Writing a host object model" guide: a workbook of
// sheets, `Range` and `Cells` with `Value` as the default member, a `Worksheets` collection that
// `For Each` can walk, and unqualified `Range("A1")` through the global object.
import { scalar } from 'vba-interpreter/runtime';
import {
	EMPTY,
	VbaRuntimeError,
	hostClass,
	toLng,
	toStr,
	vLng,
	vObj,
	vStr,
	type Value,
	type VbaObject,
} from 'vba-to-js/host';

export interface Sheet {
	readonly name: string;
	readonly cells: Map<string, Value>;
}

export interface Book {
	readonly sheets: Sheet[];
	active: Sheet;
}

interface Cell {
	readonly sheet: Sheet;
	readonly row: number;
	readonly column: number;
}

const columnName = (column: number): string => String.fromCharCode(64 + column);
const key = (c: Cell): string => `${columnName(c.column)}${c.row}`;

/** Excel's error for a bad argument to an object model method. */
const failed = (): never => {
	throw new VbaRuntimeError(1004, 'Application-defined or object-defined error');
};

function parseAddress(sheet: Sheet, address: string): Cell {
	const m = /^\$?([A-Z])\$?(\d{1,7})$/i.exec(address.trim());
	if (!m) return failed();
	return { sheet, row: Number(m[2]), column: m[1]!.toUpperCase().charCodeAt(0) - 64 };
}

function cellAt(sheet: Sheet, row: Value, column: Value): Cell {
	const r = toLng(row);
	const c = toLng(column);
	if (r < 1 || c < 1 || c > 26) return failed();
	return { sheet, row: r, column: c };
}

// `Range`: Value is the default member, so `Range("A1") = 5` and `x = Cells(1, 1)` work.
const makeRange = hostClass<Cell>({
	name: 'Range',
	defaultMember: 'Value',
	members: {
		Value: {
			get: (c) => c.sheet.cells.get(key(c)) ?? EMPTY,
			let: (c, _args, value) => {
				c.sheet.cells.set(key(c), scalar(value));
			},
		},
		Address: { get: (c) => vStr(`$${columnName(c.column)}$${c.row}`) },
		Row: { get: (c) => vLng(c.row) },
		Column: { get: (c) => vLng(c.column) },
		Offset: {
			params: ['RowOffset', 'ColumnOffset'],
			get: (c, [rows = EMPTY, columns = EMPTY]) =>
				range(cellAt(c.sheet, vLng(c.row + toLng(rows)), vLng(c.column + toLng(columns)))),
		},
	},
});
const range = (c: Cell): Value => vObj(makeRange(c));

// `Worksheet`: the sheet itself is the identity, so `Is` compares sheets, not wrappers.
const makeSheet = hostClass<Sheet>({
	name: 'Worksheet',
	members: {
		Name: { get: (s) => vStr(s.name) },
		Range: {
			params: ['Cell1'],
			get: (s, [address = EMPTY]) => range(parseAddress(s, toStr(address))),
		},
		Cells: {
			params: ['RowIndex', 'ColumnIndex'],
			get: (s, [r = EMPTY, c = EMPTY]) => range(cellAt(s, r, c)),
		},
	},
	identity: (s) => s,
});

// `Worksheets`: Item is the default member (`Worksheets(1)`, `Worksheets("Data")`), and the
// collection enumerates its sheets for `For Each`.
const makeSheets = hostClass<Book>({
	name: 'Sheets',
	defaultMember: 'Item',
	members: {
		Count: { get: (b) => vLng(b.sheets.length) },
		Item: {
			params: ['Index'],
			get: (b, [index = EMPTY]) => {
				const i = scalar(index);
				const sheet =
					i.vt === 8
						? b.sheets.find((s) => s.name.toLowerCase() === i.v.toLowerCase())
						: b.sheets[toLng(i) - 1];
				if (!sheet) throw new VbaRuntimeError(9);
				return vObj(makeSheet(sheet));
			},
		},
	},
	enumerate: (b) => b.sheets.map((s) => vObj(makeSheet(s))),
});

/** The global object: its members resolve as unqualified names (`Range`, `Cells`, `ActiveSheet`). */
export const makeGlobals = hostClass<Book>({
	name: 'Application',
	members: {
		ActiveSheet: { get: (b) => vObj(makeSheet(b.active)) },
		// `Worksheets("Data")` arrives as one call with arguments: a member without parameters
		// applies them to its result's default member, as Office's object models do.
		Worksheets: {
			get: (b, args) => {
				const sheets = makeSheets(b);
				return args.length > 0 ? sheets.get('', args) : vObj(sheets);
			},
		},
		Range: {
			params: ['Cell1'],
			get: (b, [address = EMPTY]) => range(parseAddress(b.active, toStr(address))),
		},
		Cells: {
			params: ['RowIndex', 'ColumnIndex'],
			get: (b, [r = EMPTY, c = EMPTY]) => range(cellAt(b.active, r, c)),
		},
	},
});

/** A workbook with empty sheets of the given names; the first is active. */
export function createBook(names: readonly string[]): Book {
	const sheets = names.map((name) => ({ name, cells: new Map<string, Value>() }));
	return { sheets, active: sheets[0]! };
}

/** The host object of a sheet, for `documentObjects` (the sheet's document module). */
export const sheetObject = (sheet: Sheet): VbaObject => makeSheet(sheet);

/** A `Range` object for one cell, as the host passes it to `Worksheet_Change`. */
export const rangeObject = (sheet: Sheet, address: string): Value =>
	range(parseAddress(sheet, address));
