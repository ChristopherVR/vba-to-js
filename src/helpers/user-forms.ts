// `UserForms` in translated code: the loaded forms of the program, in the order they were loaded,
// counted from 0. `loadedForms({ Dialog })` names the form modules `Add` can make a form of.
import { VbaRuntimeError, toLng, toStr } from 'vba-interpreter/runtime';
import { openForms } from './form-registry';
import { loading, makeForm } from './forms';
import { session } from './session';
import { runSteps } from './steps';
import { toValue, type Variant } from './values';

type FormClasses = Readonly<Record<string, new () => object>>;

class UserFormsCollection {
	constructor(private readonly classes: FormClasses) {}

	private get forms(): object[] {
		const current = session();
		return [...openForms].filter(([, owner]) => owner === current).map(([form]) => form);
	}

	get Count(): number {
		return this.forms.length;
	}

	/** Error 9 for a form that is not there. */
	Item(index: Variant): any {
		const form = this.forms[toLng(toValue(index), session())];
		if (!form) throw new VbaRuntimeError(9);
		return form;
	}

	/** Loads a new form of a module, given by name; a Promise when its Initialize waits. */
	Add(...args: [name: Variant]): any {
		if (args.length !== 1) throw new VbaRuntimeError(450);
		const [name] = args;
		const wanted = toStr(toValue(name), session()).toLowerCase();
		const key = Object.keys(this.classes).find((k) => k.toLowerCase() === wanted);
		if (key === undefined) throw new VbaRuntimeError(424);
		const form = makeForm(this.classes[key]!);
		const ready = runSteps(loading(form));
		return ready instanceof Promise ? ready.then(() => form) : form;
	}

	[Symbol.iterator](): Iterator<object> {
		return this.forms[Symbol.iterator]();
	}
}

/** The collection `UserForms`, over the form modules of the project. */
export const loadedForms = (classes: FormClasses): UserFormsCollection =>
	new UserFormsCollection(classes);

Object.defineProperty(UserFormsCollection, 'name', { value: 'UserForms' });
