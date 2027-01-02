// A module's function values. VBA has no function values, so each one is an object of one
// generated class per module, `<Module>Fn`, that knows which procedure it stands for (`Id`), the
// environment it was made in (`Env`, a closure's captured variables) and, in a class module, the
// object it belongs to (`Self`). Its `Apply` method calls the procedure:
//
//   Set f = TsSupport.MakeFunction(New Module1Fn, 2, env)   ' const f = (x) => x + n
//   y = f.Apply(1)                                          ' f(1)
//
// The procedures are the functions' bodies, hoisted into the module: `Public` in a standard
// module (the dispatcher calls them), `Friend` in a class module (through its typed `Self`).
// A closure's environment is a generated class too, `<Module>Env`, with a field per captured
// variable and the enclosing environment as `Parent` (see substitutes/capture.ts).
import type * as B from '@babel/types';
import { vbaIdentifier } from './own-names';
import type { ModuleContext } from './context';
import type { GeneratedClass } from './generated';
import { COM_MEMBERS } from './legal-names';
import { NameAllocator } from './names-alloc';
import type { PlannedProcedure } from './output';
import { stringOut } from './syntax';
import type { Parameters } from './value-functions';
import {
	analyseCaptures,
	type Binding,
	type CaptureAnalysis,
	type Owner,
} from './substitutes/capture';

/** One `Case` of the dispatcher: the procedure a function value calls. */
interface Target {
	readonly id: number;
	/** The qualified procedure name (`Module1.MainLambda`, `Self.MainLambda`). */
	readonly procedure: string;
	readonly params: Parameters;
	readonly returns: boolean;
	readonly env: boolean;
}

/** What the lambdas of a module know about one function they write as a procedure. */
export interface LambdaProcedure {
	readonly name: string;
	readonly id: number;
	/** The name of the environment parameter, when the function needs one. */
	readonly envParam: string | null;
}

export class LambdaSite {
	private dispatcher: GeneratedClass | null = null;
	private readonly targets: Target[] = [];
	private readonly analyses = new Map<B.Node, CaptureAnalysis>();
	/** The analysis each nested function belongs to. */
	private readonly rootOf = new Map<B.Node, CaptureAnalysis>();
	private readonly envClasses = new Map<Owner, { name: string; fields: Map<Binding, string> }>();
	/** Function nodes already hoisted, with their procedure. */
	readonly hoisted = new Map<B.Node, LambdaProcedure>();
	/** Module-level functions referenced as values, by lower-case name, with their Id. */
	private readonly named = new Map<string, number>();
	private maxArgs = 0;
	private readonly members: PlannedProcedure[] = [
		{ name: 'Apply', kind: 'Function', scope: 'Public' },
	];

	constructor(private readonly ctx: ModuleContext) {}

	/** The capture analysis covering a function (its own, for a top-level one). */
	analysis(fn: B.Node): CaptureAnalysis {
		const known = this.rootOf.get(fn);
		if (known) return known;
		const a = analyseCaptures(fn, this.ctx.helpers);
		this.analyses.set(fn, a);
		for (const f of a.functions) this.rootOf.set(f, a);
		return a;
	}

	/** The dispatcher class's name. */
	get className(): string {
		if (!this.dispatcher) {
			this.dispatcher = this.ctx.generated.addClass(
				`${this.ctx.info.name}Fn`,
				() => this.render(),
				this.members,
			);
			this.ctx.generated.support.functionClass(this.dispatcher.name);
		}
		return this.dispatcher.name;
	}

	/** Adds a procedure the dispatcher can call; returns its Id. */
	addTarget(procedure: string, params: Parameters, returns: boolean, env: boolean): number {
		void this.className;
		// What Apply keeps a result with.
		if (returns) this.ctx.generated.support.call('LetAny');
		if (params.objects?.length) this.ctx.generated.support.call('ObjectOf');
		const id = this.targets.length + 1;
		this.targets.push({ id, procedure, params, returns, env });
		this.maxArgs = Math.max(this.maxArgs, params.count);
		if (params.rest) {
			this.maxArgs = Math.max(this.maxArgs, this.ctx.program.functions.given.most);
			this.ctx.generated.support.call('RestItems');
		}
		return id;
	}

	/** The Id of a module-level function used as a value (made on first use). */
	namedTarget(name: string, procedure: string, params: Parameters, returns: boolean): number {
		const key = name.toLowerCase();
		const known = this.named.get(key);
		if (known !== undefined) return known;
		const id = this.addTarget(procedure, params, returns, false);
		this.named.set(key, id);
		return id;
	}

	/** The environment class of an owner, and its field for each captured binding. */
	envClass(owner: Owner, a: CaptureAnalysis): { name: string; fields: Map<Binding, string> } {
		const known = this.envClasses.get(owner);
		if (known) return known;
		const names = new NameAllocator(['Parent', ...COM_MEMBERS]);
		const fields = new Map<Binding, string>();
		for (const b of a.fields.get(owner) ?? []) fields.set(b, names.fresh(vbaIdentifier(b.name)));
		const cls = this.ctx.generated.addClass(`${this.ctx.info.name}Env`, () => [
			'Option Explicit',
			"' The variables a closure shares with the procedure that made it.",
			'Public Parent As Object',
			...[...fields.values()].map((f) => `Public ${f} As Variant`),
		]);
		const entry = { name: cls.name, fields };
		this.envClasses.set(owner, entry);
		return entry;
	}

	/** The dispatcher's lines. */
	private render(): string[] {
		const support = this.ctx.generated.support.name;
		const args = Array.from(
			{ length: Math.max(this.maxArgs, this.ctx.generated.applied) },
			(_, k) => `a${k + 1}`,
		);
		// (An array that a function changes is the caller's.)
		const changed = new Set(this.targets.flatMap((t) => t.params.changed));
		const out = [
			'Option Explicit',
			"' A function value: Apply calls the procedure Id names, with the environment it was made in.",
			'Public Id As Long',
			'Public Env As Object',
		];
		if (this.ctx.generated.support.hasFunctionFields)
			out.push("' The properties of the function itself.", 'Public Fields As Object');
		if (this.ctx.isClass) out.push(`Public Self As ${this.ctx.info.name}`);
		out.push(
			...this.calls(
				`Apply(${args.map((a, k) => `Optional ${changed.has(k) ? 'ByRef' : 'ByVal'} ${a} As Variant`).join(', ')})`,
				(k) => args[k] as string,
				(from) => `${support}.RestItems(${args.slice(from).join(', ')})`,
				// (To Excel an empty array is missing too.)
				(k) => `If IsMissing(${args[k]}) And Not IsArray(${args[k]}) Then ${args[k]} = Empty`,
			),
		);
		if (this.ctx.generated.support.asksFunctions)
			out.push(
				...this.details('Length', 'Long', (p) => `${p.told?.length ?? p.count}`),
				...this.details('Name', 'String', (p) => stringOut(p.told?.name ?? '').text),
			);
		if (!this.ctx.generated.support.appliesAll) return out;
		this.members.push({ name: 'ApplyAll', kind: 'Function', scope: 'Public' });
		for (const name of ['LetAny', 'GivenItem', 'ArraySlice']) this.ctx.generated.support.call(name);
		out.push(
			"' The same with the arguments in one array: f(...items).",
			...this.calls(
				'ApplyAll(ByVal items As Variant)',
				(k) => `${support}.GivenItem(items, ${k})`,
				(from) => `${support}.ArraySlice(items, ${from})`,
			),
		);
		return out;
	}

	/** What each function says of itself. */
	private details(name: string, type: string, of: (p: Parameters) => string): string[] {
		const i = this.ctx.options.indent;
		this.members.push({ name, kind: 'Property Get', scope: 'Public' });
		return [
			`Public Property Get ${name}() As ${type}`,
			`${i}Select Case Id`,
			...this.targets.flatMap(({ id, params }) => [
				`${i.repeat(2)}Case ${id}`,
				`${i.repeat(3)}${name} = ${of(params)}`,
			]),
			`${i}End Select`,
			'End Property',
		];
	}

	/**
	 * A member of the dispatcher: `item` gives an argument, `items` those from a place on, and
	 * `given` the statement that makes one that was left out Empty.
	 */
	private calls(
		head: string,
		item: (at: number) => string,
		items: (from: number) => string,
		given?: (at: number) => string,
	): string[] {
		const i = this.ctx.options.indent;
		const support = this.ctx.generated.support.name;
		const name = head.replace(/\(.*/s, '');
		const out = [
			`Public Function ${head} As Variant`,
			`${i}Dim result As Variant`,
			`${i}Select Case Id`,
		];
		for (const t of this.targets) {
			const { count, rest } = t.params;
			const own = Array.from({ length: rest ? count - 1 : count }, (_, k) =>
				t.params.objects?.includes(k) ? `${support}.ObjectOf(${item(k)})` : item(k),
			);
			if (rest) own.push(items(count - 1));
			const list = [...(t.env ? ['Env'] : []), ...own].join(', ');
			out.push(`${i.repeat(2)}Case ${t.id}`);
			if (given) out.push(...t.params.maybe.map((k) => i.repeat(3) + given(k)));
			out.push(
				t.returns
					? `${i.repeat(3)}${support}.LetAny result, ${t.procedure}(${list})`
					: `${i.repeat(3)}${t.procedure}${list ? ` ${list}` : ''}`,
			);
		}
		out.push(
			`${i}End Select`,
			`${i}If IsObject(result) Then Set ${name} = result Else ${name} = result`,
			'End Function',
		);
		return out;
	}
}
