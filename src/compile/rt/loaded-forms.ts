// `UserForms`: the instances of form modules that are loaded, in the order they were, counted
// from 0. `Add` makes an instance from the name of a form module.
import {
	noMember,
	toLng,
	toStr,
	VbaRuntimeError,
	vInt,
	vObj,
	type MaybePromise,
	type Value,
	type VbaEnv,
	type VbaObject,
} from 'vba-interpreter/runtime';
import type { ClassInstance } from './classes';

export class LoadedForms implements VbaObject {
	private readonly forms = new Set<ClassInstance>();
	/** A new instance of the form module of that name, or null (the registry's). */
	create: (name: string) => MaybePromise<Value> | null = () => null;

	constructor(private readonly env: VbaEnv) {}

	/** Records whether a form is loaded. */
	mark(form: ClassInstance, loaded: boolean): void {
		if (loaded) this.forms.add(form);
		else this.forms.delete(form);
	}

	clear(): void {
		this.forms.clear();
	}

	typeName(): string {
		return 'UserForms';
	}

	get(name: string, args: readonly Value[]): MaybePromise<Value> {
		switch (name.toLowerCase()) {
			case 'count':
				return vInt(this.forms.size);
			case '':
			case 'item':
				return this.item(args);
			case 'add':
				return this.add(args);
			default:
				return noMember(name);
		}
	}

	call(name: string, args: readonly Value[]): MaybePromise<Value> {
		return this.get(name, args);
	}

	let(name: string): void {
		noMember(name);
	}

	set(name: string): void {
		noMember(name);
	}

	enumerate(): Iterable<Value> {
		return [...this.forms].map((form) => vObj(form));
	}

	private item([index, ...more]: readonly Value[]): Value {
		if (!index || more.length > 0) throw new VbaRuntimeError(450);
		const form = [...this.forms][toLng(index, this.env)];
		if (!form) throw new VbaRuntimeError(9);
		return vObj(form);
	}

	private add([name, ...more]: readonly Value[]): MaybePromise<Value> {
		if (!name || more.length > 0) throw new VbaRuntimeError(450);
		const made = this.create(toStr(name, this.env));
		if (!made) throw new VbaRuntimeError(424);
		return made;
	}
}
