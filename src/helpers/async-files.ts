// File statements over any platform's file system (Node's, a browser's private files), which may
// answer with Promises. The runtime's file table does the work, as in `files.ts`.
import {
	fileClose,
	fileGet,
	fileInput,
	fileLineInput,
	fileOpen,
	filePrint,
	filePut,
	fileSeek,
	fileWidth,
	fileWrite,
	letAs,
	nameFile,
	scalar,
	toLng,
	type FileMode,
	type Value,
} from 'vba-interpreter/runtime';
import { kind, lockRange, shape, type Cell } from './files';
import { printItems } from './objects';
import { image, restore, scalarField, vt, type Composite, type Field } from './record-image';
import { session } from './session';
import type { Ref } from './types';
import { fromStored, fromVariant, toValue, type Variant } from './values';

const fileLong = (v: Variant): number => toLng(scalar(toValue(v)), session());
const filePosition = (v: Variant): number | null => (v === undefined ? null : fileLong(v));

function storeRead(place: Ref<Variant>, type: Field, value: Value): void {
	place.value =
		type === 'Variant' ? fromVariant(value) : fromStored(letAs(vt(type), value, session()));
}

const isComposite = (type: Field | Composite): type is Composite =>
	typeof type !== 'string' || type === 'Array';

/** The file statements of asynchronous translated code (see `VbaFiles`). */
export const VbaFilesAsync = {
	async Open(
		path: Variant,
		mode: FileMode | null,
		access: 'Read' | 'Write' | 'ReadWrite' | null,
		_lock: string | null,
		n: Variant,
		length?: Variant,
	): Promise<void> {
		const size = length === undefined ? undefined : toValue(length);
		await fileOpen(session(), toValue(path), mode, access, toValue(n), size);
	},
	async Close(...numbers: Variant[]): Promise<void> {
		await fileClose(session(), numbers.map(toValue));
	},
	async Name(before: Variant, after: Variant): Promise<void> {
		await nameFile(session(), toValue(before), toValue(after));
	},
	async Print(n: Variant, ...items: Variant[]): Promise<void> {
		const number = fileLong(n);
		printItems(items, (parts) => filePrint(session(), number, parts));
	},
	async Write(n: Variant, ending: ',' | ';' | null, ...items: Variant[]): Promise<void> {
		await fileWrite(session(), fileLong(n), items.map(toValue), ending === null);
	},
	async LineInput(n: Variant, target: Ref<Variant>): Promise<void> {
		storeRead(target, 'String', await fileLineInput(session(), fileLong(n)));
	},
	async Input(n: Variant, ...targets: Cell[]): Promise<void> {
		const kinds = targets.map(([, type]) => kind(type));
		const values = await fileInput(session(), fileLong(n), kinds);
		targets.forEach(([place, type], i) => storeRead(place, type, values[i] as Value));
	},
	async Get(
		n: Variant,
		at: Variant,
		place: Ref<Variant>,
		type: Field | Composite,
		width?: number,
	): Promise<void> {
		const target = place.value;
		if (isComposite(type)) {
			const form = { variant: false };
			restore(
				target,
				await fileGet(session(), fileLong(n), filePosition(at), image(target, type), form),
			);
			return;
		}
		const field = scalarField(target, type);
		const form = shape(type, width);
		storeRead(place, type, await fileGet(session(), fileLong(n), filePosition(at), field, form));
	},
	async Put(
		n: Variant,
		at: Variant,
		value: Variant,
		type: Field | Composite,
		width?: number,
	): Promise<void> {
		const field = isComposite(type) ? image(value, type) : scalarField(value, type);
		const form = isComposite(type) ? { variant: false } : shape(type, width);
		await filePut(session(), fileLong(n), filePosition(at), field, form);
	},
	async Seek(n: Variant, at: Variant): Promise<void> {
		await fileSeek(session(), fileLong(n), fileLong(at));
	},
	async Width(n: Variant, width: Variant): Promise<void> {
		await fileWidth(session(), toValue(n), toValue(width));
	},
	async Lock(n: Variant, from?: Variant, to?: Variant): Promise<void> {
		lockRange(session(), n, from, to);
	},
	async Unlock(n: Variant, from?: Variant, to?: Variant): Promise<void> {
		lockRange(session(), n, from, to);
	},
};
