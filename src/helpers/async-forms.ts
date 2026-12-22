// UserForms whose handlers, or whose host object, may wait: `UserForm_Initialize` runs when
// `LoadAsync` is awaited, as a constructor cannot wait, so an asynchronous translation makes a
// form with `vbNew(Dialog, LoadAsync)`.
import { dropDefault, knownDefault, loading, makeDefault, unloading } from './forms';
import { heldObject } from './lifetime';
import { runLater } from './steps';

/** `Load form`, which also gives a new form its host object and runs its UserForm_Initialize. */
export const LoadAsync = (form: unknown): Promise<void> => runLater(loading(form));

/** `Unload form`: UserForm_QueryClose is awaited, and so is the host that closes the form. */
export const UnloadAsync = (form: unknown): Promise<void> => runLater(unloading(form));

/** The default instance of a form module (see `defaultForm`). */
export async function defaultFormAsync<T extends object>(ctor: new () => T): Promise<T> {
	let form = knownDefault(ctor);
	if (!form) {
		form = makeDefault(ctor);
		try {
			await LoadAsync(form);
		} catch (error) {
			dropDefault(ctor, form);
			throw error;
		}
	}
	return heldObject(form) as T;
}
