// The functions and classes that code over iterators calls, written into the project when the first
// one needs them: the values of an iterator as an array, and the steps of something whose kind only
// shows at run time.
import type * as B from '@babel/types';
import type { HandFile } from '../files';
import { call, id } from '../rewrite';
import { code } from './code';
import type { Model, Protocol } from './model';

type Helper = 'stepsOf' | 'listOf' | 'firstOf';

export class Helpers {
	private readonly made = new Map<Helper, { name: string; file: HandFile; users: Set<HandFile> }>();
	private listSteps: string | null = null;

	constructor(private readonly model: Model) {}

	call(file: HandFile, helper: Helper, args: B.Expression[]): B.Expression {
		let at = this.made.get(helper);
		if (!at)
			this.made.set(
				helper,
				(at = { name: this.model.project.names.fresh(helper), file, users: new Set() }),
			);
		at.users.add(file);
		return call(id(at.name), args);
	}

	/** Writes the helpers that were called. The classes of the project are all known by now. */
	write(): void {
		const { names, project } = this.model;
		for (const [helper, { name, file, users }] of this.made) {
			const text = helper === 'stepsOf' ? this.stepsOf() : TEXTS[helper];
			file.program.body.push(...code(text, { ...names, name }));
			for (const user of users) project.share(file, user, [name]);
		}
		if (this.listSteps) {
			const file = this.made.get('stepsOf')?.file as HandFile;
			file.program.body.push(...code(listSteps(this.model), { ...names, name: this.listSteps }));
		}
	}

	private stepsOf(): string {
		const { classes, sources, names } = this.model;
		this.listSteps = this.model.project.names.fresh('ListSteps');
		const steppers = [
			...new Set(sources.flatMap((s) => (s.lazy && s.className ? [s.className] : []))),
			this.listSteps,
		];
		const held = this.model.project.listClass;
		const own = new Set([...steppers, held]);
		const iterables = classes.filter((c) => !own.has(c.name) && this.model.isIterable(c.node));
		const asked = [
			...steppers.map(
				(c) => `if (values instanceof ${c}) { const found: ${c} = values; return found; }`,
			),
			...iterables.map((c) => {
				const made = `found.${
					this.model.memberOf(c.node, names.iterate) ? names.iterate : names.iterateAsync
				}()`;
				return `if (values instanceof ${c.name}) { const found: ${c.name} = values; return ${
					this.model.iteratesLazily(c.node) ? made : `new ${this.listSteps}(${made})`
				}; }`;
			}),
		];
		return `function $name(values: any): object {
			if (typeof values === 'string') { const text: string = values; return new ${this.listSteps}(text.split('')); }
			${held ? `if (values instanceof ${held}) { const found: ${held}<any> = values; return new ${this.listSteps}([...found]); }` : ''}
			if (Array.isArray(values)) return new ${this.listSteps}(values);
			${asked.join('\n')}
			return new ${this.listSteps}([...values]);
		}`;
	}
}

const TEXTS: Readonly<Record<'listOf' | 'firstOf', string>> = {
	listOf: `function $name(steps: object): any[] {
		const list: any[] = [];
		while (steps.$moveNext()) list.push(steps.$current);
		return list;
	}`,
	firstOf: `function $name(steps: object, count: number): any[] {
		const list: any[] = [];
		while (list.length < count) {
			let value: any = undefined;
			if (steps.$moveNext()) value = steps.$current;
			list.push(value);
		}
		steps.$finish();
		return list;
	}`,
};

/** The class that steps through an array. */
function listSteps(model: Model): string {
	const { needs } = model;
	const need = (need: Parameters<typeof needs.has>[0], text: string): string =>
		needs.has(need) ? text : '';
	const finishes = needs.has('finish') || needs.has('takeReturn') || needs.has('fail');
	return `class $name {
		public $current: any;
		${need('sent', 'public $sent: any;')}
		private list: any[];
		private position: number = 0;
		constructor(listGiven: any[]) { this.list = listGiven; }
		$moveNext(): boolean {
			if (this.position >= this.list.length) { this.$current = undefined; return false; }
			this.$current = this.list[this.position];
			this.position++;
			return true;
		}
		${finishes ? '$finish(): boolean { this.position = this.list.length; this.$current = undefined; return false; }' : ''}
		${optionalMembers(model, true)}
	}`;
}

/** `next()`, `return()` and `throw()` as TypeScript gives them, over the members a loop uses. */
export function optionalMembers({ needs, keepsErrors }: Model, fails = false): string {
	const [type, error] = keepsErrors ? ['any', 'message'] : ['string', 'new Error(message)'];
	const parts: string[] = [];
	if (needs.has('takeNext'))
		parts.push(
			needs.has('sent')
				? `$takeNext(value?: any): $step { this.$sent = value; const more = this.$moveNext(); return new $step(!more, this.$current); }`
				: `$takeNext(): $step { const more = this.$moveNext(); return new $step(!more, this.$current); }`,
		);
	if (needs.has('takeReturn'))
		parts.push(
			fails
				? `$takeReturn(value?: any): $step { this.$finish(); return new $step(true, value); }`
				: `$takeReturn(value?: any): $step { this.returned = value; const more = this.$finish(); return new $step(!more, this.$current); }`,
		);
	if (needs.has('takeThrow'))
		parts.push(
			`$takeThrow(message: ${type}): $step { const more = this.$fail(message); return new $step(!more, this.$current); }`,
		);
	if (needs.has('fail') && fails)
		parts.push(`$fail(message: ${type}): boolean { this.$finish(); throw ${error}; }`);
	return parts.join('\n');
}

/** The class of `{ value, done }`. */
export const stepClass = (names: Protocol): B.Statement[] =>
	code(
		`class $step {
			public value: any;
			public done: boolean;
			constructor(doneGiven: boolean, valueGiven?: any) { this.value = valueGiven; this.done = doneGiven; }
		}`,
		{ step: names.step },
	);
