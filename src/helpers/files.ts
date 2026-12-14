// Synchronous translated procedures use the runtime's file table only when
// their host grants the session an in-memory file system. No ambient paths.
import {
	VT,
	VbaRuntimeError,
	fileOpen,
	fileClose,
	filePrint,
	fileWrite,
	fileInput,
	fileLineInput,
	fileGet,
	filePut,
	fileSeek,
	fileWidth,
	fileLock,
	nameFile,
	letAs,
	scalar,
	toLng,
	type Value,
	type FileMode,
	type InputKind,
} from 'vba-interpreter/runtime';
import { MemoryFileSystem } from '../browser/index';
import type { VbaTypeName } from '../bridge/types';
import { session } from './session';
import { printParts } from './objects';
import type { Ref } from './types';
import { toValue, fromValue, fromVariant, type Variant } from './values';

type Field = Exclude<VbaTypeName, 'Object'>;
type Cell = readonly [Ref<Variant>, Field];

function context() {
	const s = session();
	if (!(s.platform.files instanceof MemoryFileSystem)) throw new VbaRuntimeError(445);
	return s;
}

function sync(result: void | Promise<void>): void {
	if (result instanceof Promise) {
		void result.catch(() => undefined);
		throw new VbaRuntimeError(445);
	}
}

const number = (v: unknown) => toLng(scalar(toValue(v)), context());
const position = (v: unknown) => (v === undefined ? null : number(v));
const vt = (field: Field) => (field === 'LongPtr' ? VT.LongLong : VT[field]);
const kind = (field: Field): InputKind =>
	field === 'String'
		? 'string'
		: field === 'Date' || field === 'Boolean' || field === 'Variant'
			? 'value'
			: 'number';
function store(ref: Ref<Variant>, type: Field, value: Value) {
	ref.value =
		type === 'Variant' ? fromVariant(value) : fromValue(letAs(vt(type), value, context()));
}

function record(value: Variant, type: Field) {
	return type === 'Variant' ? toValue(value) : letAs(vt(type), toValue(value), context());
}
const shape = (type: Field, width?: number) => ({
	variant: type === 'Variant',
	...(width === undefined ? {} : { fixedLength: width }),
});

export const VbaFiles = {
	Open(
		path: Variant,
		mode: FileMode | null,
		access: 'Read' | 'Write' | 'ReadWrite' | null,
		_lock: string | null,
		n: Variant,
		length?: Variant,
	) {
		sync(
			fileOpen(
				context(),
				toValue(path),
				mode,
				access,
				toValue(n),
				length === undefined ? undefined : toValue(length),
			),
		);
	},
	Close(...numbers: Variant[]) {
		sync(fileClose(context(), numbers.map(toValue)));
	},
	Name(before: Variant, after: Variant) {
		sync(nameFile(context(), toValue(before), toValue(after)));
	},
	Print(n: Variant, ...items: Variant[]) {
		filePrint(context(), number(n), printParts(items));
	},
	Write(n: Variant, ending: ',' | ';' | null, ...items: Variant[]) {
		fileWrite(context(), number(n), items.map(toValue), ending === null);
	},
	LineInput(n: Variant, target: Ref<Variant>) {
		store(target, 'String', fileLineInput(context(), number(n)));
	},
	Input(n: Variant, ...targets: Cell[]) {
		const values = fileInput(
			context(),
			number(n),
			targets.map(([, type]) => kind(type)),
		);
		targets.forEach(([ref, type], i) => store(ref, type, values[i]!));
	},
	Get(n: Variant, at: Variant, ref: Ref<Variant>, type: Field, width?: number) {
		const value = fileGet(
			context(),
			number(n),
			position(at),
			record(ref.value, type),
			shape(type, width),
		);
		store(ref, type, value);
	},
	Put(n: Variant, at: Variant, value: Variant, type: Field, width?: number) {
		filePut(context(), number(n), position(at), record(value, type), shape(type, width));
	},
	Seek(n: Variant, at: Variant) {
		fileSeek(context(), number(n), number(at));
	},
	Width(n: Variant, width: Variant) {
		fileWidth(context(), toValue(n), toValue(width));
	},
	Lock(n: Variant) {
		fileLock(context(), toValue(n));
	},
	Unlock(n: Variant) {
		fileLock(context(), toValue(n));
	},
};
