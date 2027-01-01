// The file statements for generated code: `Open`, `Close`, `Print #`, `Write #`, `Input #`,
// `Line Input #`, `Get`, `Put`, `Seek`, `Lock`, `Unlock`, `Width #` and `Name`. Generated code
// evaluates the operands in order, as Values (references for the variables a statement fills);
// the runtime's file functions do the work over the session's platform, so a compiled program
// reads and writes files exactly as the interpreter does. `Open`, `Close` and `Name` may wait on
// the platform; the rest are synchronous. The other file statements (`Kill`, `MkDir`, `Reset`,
// ...) are library functions (`library.ts`).
import {
	fileClose,
	fileGetInto,
	fileInput,
	fileLineInput,
	fileLock,
	fileOpen,
	filePrint,
	filePut,
	fileSeek,
	fileWidth,
	fileWrite,
	nameFile,
	scalar,
	toLng,
	type FileMode,
	type InputKind,
	type MaybePromise,
	type PrintPart,
	type RecordShape,
	type Ref,
	type Value,
	type VbaSession,
} from 'vba-interpreter/runtime';
import { inTurn } from './debug';

type Access = 'Read' | 'Write' | 'ReadWrite';

/** The record shape of a Get/Put variable: Variant or not, and its `String * n` length. */
const shapeOf = (variant: boolean, fixedLength: number | undefined): RecordShape =>
	fixedLength === undefined ? { variant } : { variant, fixedLength };

export class FileStatements {
	constructor(private readonly session: VbaSession) {}

	/** A file or record number operand as a Long. */
	private number(v: Value): number {
		return toLng(scalar(v), this.session);
	}

	private record(v: Value | undefined): number | null {
		return v === undefined ? null : this.number(v);
	}

	/** `Open path For mode Access access As #n Len = len`. */
	readonly open = (
		path: Value,
		mode: FileMode | null,
		access: Access | null,
		n: Value,
		len?: Value,
	): MaybePromise<void> => fileOpen(this.session, path, mode, access, n, len);

	/** `Close #a, #b` (every file when the list is empty). */
	readonly close = (numbers: readonly Value[]): MaybePromise<void> =>
		fileClose(this.session, numbers);

	/** `Print #n, items`, with the parts Debug.Print uses. */
	readonly print = (n: Value, parts: readonly PrintPart[]): void => {
		const number = this.number(n);
		inTurn(this.session, parts, (p) => filePrint(this.session, number, p));
	};

	/** `Write #n, values`; `newline` unless the list ends with a separator. */
	readonly write = (n: Value, values: readonly Value[], newline: boolean): void =>
		fileWrite(this.session, this.number(n), values, newline);

	/** `Input #n, targets`: reads one field per target, typed by `kinds`, then stores them. */
	readonly input = (n: Value, kinds: readonly InputKind[], targets: readonly Ref[]): void => {
		const values = fileInput(this.session, this.number(n), kinds);
		targets.forEach((r, i) => r.set(values[i] as Value));
	};

	/** `Line Input #n, target`. */
	readonly lineInput = (n: Value, target: Ref): void => {
		target.set(fileLineInput(this.session, this.number(n)));
	};

	/** `Get #n, record, target`: the variable's current value gives the record's layout. */
	readonly get = (
		n: Value,
		record: Value | undefined,
		target: Ref,
		variant: boolean,
		fixedLength?: number,
	): void => {
		const shape = shapeOf(variant, fixedLength);
		const number = this.number(n);
		const at = this.record(record);
		fileGetInto(this.session, number, at, target, shape);
	};

	/** `Put #n, record, value`. */
	readonly put = (
		n: Value,
		record: Value | undefined,
		value: Value,
		variant: boolean,
		fixedLength?: number,
	): void => {
		const number = this.number(n);
		filePut(this.session, number, this.record(record), value, shapeOf(variant, fixedLength));
	};

	/** `Seek #n, position`. */
	readonly seek = (n: Value, position: Value): void =>
		fileSeek(this.session, this.number(n), this.number(position));

	/** `Lock` and `Unlock`: accepted, as one program owns its files (number and range are checked). */
	readonly lock = (n: Value, from?: Value, to?: Value): void => fileLock(this.session, n, from, to);

	/** `Width #n, width`. */
	readonly width = (n: Value, width: Value): void => fileWidth(this.session, n, width);

	/** `Name old As new`. */
	readonly name = (oldPath: Value, newPath: Value): MaybePromise<void> =>
		nameFile(this.session, oldPath, newPath);
}
