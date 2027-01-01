export type Value = number | string | boolean | null | Fn;
export type Fn = (...args: Value[]) => Value;
export class Scope {
	private readonly vars = new Map<string, Value>();
	constructor(readonly parent: Scope | null = null) {}
	find(name: string): Scope {
		if (this.vars.has(name)) return this;
		if (!this.parent) throw new ReferenceError(`${name} is not defined`);
		return this.parent.find(name);
	}
	get(name: string): Value {
		return this.find(name).vars.get(name)!;
	}
	set(name: string, v: Value) {
		this.find(name).vars.set(name, v);
		return v;
	}
	define(name: string, v: Value) {
		this.vars.set(name, v);
		return v;
	}
}
export const truthy = (v: Value) => v !== null && v !== false && v !== 0 && v !== '';
export const show = (v: Value): string =>
	typeof v === 'function' ? '<fn>' : v === null ? 'nil' : String(v);
