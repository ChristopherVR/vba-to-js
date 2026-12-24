// The watches of a standalone module, which carries no compiler: the variables of the paused
// procedure, `Me` and its fields, members, elements, literals and operators, worked out by walking
// what `watch-syntax.ts` read. Anything else is answered as an expression that does not compile.
import { Udt, VbaRuntimeError, type Ref, type Value } from 'vba-interpreter/runtime';
import type { DebugProcedure, DebugTable } from '../../abi/debug-table';
import type { ClassInstance } from '../classes';
import { hs } from '../lifetime';
import { isLazy, readRef } from '../lazy';
import type { RuntimeServices } from '../runtime';
import { agreed, PlainOperators } from './plain-operators';
import { fieldValue } from './values';
import type { CompiledWatch, CompileWatch } from './watch-runner';
import { refuse, WatchParser, WatchRefusal, type WatchNode } from './watch-syntax';

/** What a watch can name, by lower-case name, as positions among its arguments. */
class Names {
	readonly args: CompiledWatch['args'][number][] = [];
	private readonly found = new Map<string, number>();

	constructor(
		private readonly procedure: DebugProcedure,
		readonly table: DebugTable,
	) {}

	/** The position of the reference to the variable `name`, if the procedure has one. */
	variable(name: string): number | undefined {
		const index = this.procedure.variables.findIndex((v) => v.toLowerCase() === name);
		return index < 0 ? undefined : this.argument(name, 'frameRef', index);
	}

	/** The position of `Me`. */
	me(): number | undefined {
		return this.procedure.me ? this.argument('me', 'frameValue', 0) : undefined;
	}

	/** Whether `name` is a field of the class the procedure stands in. */
	isField(name: string): boolean {
		if (!this.procedure.me || this.procedure.constants?.includes(name)) return false;
		const fields = this.table.classes.get(this.procedure.module.toLowerCase());
		return fields?.some((f) => f.name.toLowerCase() === name) ?? false;
	}

	private argument(name: string, from: 'frameRef' | 'frameValue', index: number): number {
		let at = this.found.get(name);
		if (at === undefined) {
			at = this.args.push({ from, index }) - 1;
			this.found.set(name, at);
		}
		return at;
	}
}

class Evaluator {
	private readonly operators: PlainOperators;

	constructor(
		private readonly services: RuntimeServices,
		private readonly names: Names,
		private readonly given: readonly unknown[],
		compareText: boolean,
	) {
		this.operators = new PlainOperators(services.ops, compareText);
	}

	async value(e: WatchNode): Promise<Value> {
		switch (e.kind) {
			case 'literal':
				return e.value;
			case 'name':
				return this.name(e.name);
			case 'member':
				return this.member(await this.value(e.object), e.name, []);
			case 'index':
				return this.index(e);
			case 'unary':
				return this.operators.unary(e.operator, await this.value(e.operand));
			case 'binary': {
				const left = await this.value(e.left);
				const right = await this.value(e.right);
				const worked = [e.left, e.right].some((o) => o.kind === 'binary');
				return this.operators.binary(e.operator, left, right, worked);
			}
		}
	}

	private async index({ target, args }: Extract<WatchNode, { kind: 'index' }>): Promise<Value> {
		const object = target.kind === 'member' ? await this.value(target.object) : undefined;
		const base = object ? undefined : await this.value(target);
		const at: Value[] = [];
		for (const a of args) at.push(await this.value(a));
		if (target.kind === 'member' && object?.vt === 9) return this.member(object, target.name, at);
		const { objects, storage } = this.services;
		const from =
			base ?? (await this.member(object as Value, (target as { name: string }).name, []));
		return this.hold(await objects.idx(from, at, storage.ix));
	}

	private async name(name: string): Promise<Value> {
		if (name === 'me') return this.me().value;
		const at = this.names.variable(name);
		if (at !== undefined) return readRef(this.given[at] as Ref);
		return this.field(name);
	}

	private me(): ClassInstance {
		return this.given[this.names.me() as number] as ClassInstance;
	}

	/** A field of `Me`, private or not. */
	private field(name: string): Value {
		const { classes } = this.names.table;
		const value = fieldValue(this.me(), name, classes, this.services.adapter);
		return value ?? refuse(`\`${name}\``);
	}

	private async member(on: Value, name: string, args: readonly Value[]): Promise<Value> {
		if (on.vt === 36 && on.v instanceof Udt) {
			const key = on.v.type.fields.find((f) => f.name.toLowerCase() === name.toLowerCase());
			if (!key) throw new VbaRuntimeError(438);
			return on.v.get(key.name);
		}
		return this.hold(await this.services.objects.mget(on, name, args));
	}

	/** An object a call gives lives until the watch is done. */
	private hold(v: Value): Value {
		return this.services.guard.pins.lend(v);
	}
}

/** Refuses the names `e` uses that the procedure does not have, before anything runs. */
function check(e: WatchNode, names: Names): void {
	switch (e.kind) {
		case 'name':
			if (e.name === 'me' ? names.me() === undefined : names.variable(e.name) === undefined) {
				if (e.name === 'me' || !names.isField(e.name)) refuse(`\`${e.name}\``);
				names.me();
			}
			return;
		case 'member':
			return check(e.object, names);
		case 'index':
			check(e.target, names);
			for (const a of e.args) check(a, names);
			return;
		case 'unary':
			return check(e.operand, names);
		case 'binary':
			check(e.left, names);
			check(e.right, names);
	}
}

const NO_TYPE = 'an assignment to a variable of this type';

/** `v` as a variable of VarType `type` holds it (`DebugProcedure.types`). */
function converted(services: RuntimeServices, type: number, v: Value, set: boolean): Value {
	if (set) {
		if (v.vt !== 9) throw new VbaRuntimeError(424);
		if (type === 12 || type === 9 || (type === -9 && v.v === null)) return v;
		return refuse(NO_TYPE);
	}
	if (type <= 0 || type === 9) return refuse(NO_TYPE);
	if (v.vt === 9 || v.vt === 36) return refuse('an assignment of an object or a record');
	if (type === 12) return v;
	if (type === 4) return services.conv.letSng(v);
	return agreed(
		() => services.conv.letAs(type, v, true),
		() => services.conv.letAs(type, v, false),
	);
}

/** `work`, whose refusals are answers and not errors of the program. */
const refusing =
	(work: (given: readonly unknown[]) => Promise<Value>): CompiledWatch['run'] =>
	(...given) =>
		work(given).catch((e: unknown) => {
			if (e instanceof WatchRefusal) return e.message;
			throw e;
		});

export const plainWatches =
	(table: DebugTable, services: RuntimeServices): CompileWatch =>
	(index, _line, text, kind) => {
		const procedure = table.procedures[index];
		if (!procedure) return 'The program is not paused in that procedure';
		const names = new Names(procedure, table);
		const evaluator = (given: readonly unknown[]) =>
			new Evaluator(services, names, given, procedure.compareText ?? false);
		try {
			if (kind === 'value') {
				const e = new WatchParser(text).expression();
				check(e, names);
				return { args: names.args, run: refusing((given) => evaluator(given).value(e)) };
			}
			const { set, name, value } = new WatchParser(text).assignment();
			const target = names.variable(name);
			if (target === undefined)
				return refuse('an assignment to anything but a variable of the procedure');
			check(value, names);
			const type = procedure.types[procedure.variables.findIndex((v) => v.toLowerCase() === name)];
			return {
				args: names.args,
				run: refusing(async (given) => {
					const ref = given[target] as Ref;
					const next = converted(services, type ?? 0, await evaluator(given).value(value), set);
					ref.set(hs(next, isLazy(ref) ? ref.peek() : ref.get()));
					return { vt: 0 };
				}),
			};
		} catch (e) {
			if (e instanceof WatchRefusal) return e.message;
			throw e;
		}
	};
