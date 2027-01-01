// Synchronous translated procedures use the runtime's file table only when
// their host grants the session an in-memory file system. No ambient paths.
import {
	len,
	lenB,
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
	type VbaSession,
} from 'vba-interpreter/runtime';
import { MemoryFileSystem } from '../browser/index';
import {
	image,
	restore,
	scalarField,
	vt,
	type Layout,
	type Composite,
	type Field,
} from './record-image';
import { session } from './session';
import { printItems } from './objects';
import type { Ref } from './types';
import { toValue, fromStored, fromVariant, type Variant } from './values';

export type Cell = readonly [Ref<Variant>, Field];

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
export const kind = (field: Field): InputKind =>
	field === 'String'
		? 'string'
		: field === 'Date'
			? 'date'
			: field === 'Boolean'
				? 'boolean'
				: field === 'Variant'
					? 'value'
					: 'number';
function store(ref: Ref<Variant>, type: Field, value: Value) {
	ref.value =
		type === 'Variant' ? fromVariant(value) : fromStored(letAs(vt(type), value, context()));
}

export const shape = (type: Field, width?: number) => ({
	variant: type === 'Variant',
	...(width === undefined ? {} : { fixedLength: width }),
});

/** `Lock` and `Unlock`: the range is checked; a session owns its files, so nothing is locked. */
export function lockRange(s: VbaSession, n: Variant, from?: Variant, to?: Variant): void {
	const bound = (v: Variant) => (v === undefined ? undefined : toValue(v));
	fileLock(s, toValue(n), bound(from), bound(to));
}

export const VbaFiles = {
	Len(value: object, layout: Layout): number {
		return toLng(len(image(value, layout), session()), session());
	},
	LenB(value: object, layout: Layout): number {
		return toLng(lenB(image(value, layout), session()), session());
	},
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
		const to = number(n);
		printItems(items, (parts) => filePrint(context(), to, parts));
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
	Get(n: Variant, at: Variant, ref: Ref<Variant>, type: Field | Composite, width?: number) {
		if (typeof type !== 'string' || type === 'Array') {
			const target = ref.value;
			const value = fileGet(context(), number(n), position(at), image(target, type), {
				variant: false,
			});
			return restore(target, value);
		}
		const value = fileGet(
			context(),
			number(n),
			position(at),
			scalarField(ref.value, type),
			shape(type, width),
		);
		store(ref, type, value);
	},
	Put(n: Variant, at: Variant, value: Variant, type: Field | Composite, width?: number) {
		if (typeof type !== 'string' || type === 'Array')
			return filePut(context(), number(n), position(at), image(value, type), { variant: false });
		filePut(context(), number(n), position(at), scalarField(value, type), shape(type, width));
	},
	Seek(n: Variant, at: Variant) {
		fileSeek(context(), number(n), number(at));
	},
	Width(n: Variant, width: Variant) {
		fileWidth(context(), toValue(n), toValue(width));
	},
	Lock(n: Variant, from?: Variant, to?: Variant) {
		lockRange(context(), n, from, to);
	},
	Unlock(n: Variant, from?: Variant, to?: Variant) {
		lockRange(context(), n, from, to);
	},
};
