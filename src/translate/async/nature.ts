// Whether an expression of the output can be an object, whose default member a helper would read.
import { MAY_GIVE_OBJECT } from '../../bridge/async';
import type { Expr } from '../../ts/ast';
import type { ImportSet } from '../imports';
import type { WaitTags } from './tags';

/** Helpers that give back the value they were given, whatever it is. */
const PASSES_ON: ReadonlySet<string> = new Set([
	...['copy', 'copyArray', 'copyArgument', 'nativeVariant', 'asNumericVariant', 'variantResult'],
	...['optionalValue', 'unwrapOptionalValue', 'asVariant', 'basicValue', 'setReference'],
	...['fileNumber', 'escapeReference', 'tested', 'heldObject', 'heldOperand'],
	...['hostNumber', 'passedOn'],
]);

/** The helper a callee names, with the object it is a method of (`VariantMath`, `Err`, ...). */
export interface HelperCallee {
	readonly owner: string | undefined;
	readonly name: string;
}

export function helperCallee(callee: Expr, imports: ImportSet): HelperCallee | undefined {
	if (callee.kind === 'id') {
		const name = imports.helperOf(callee.name);
		return name === undefined ? undefined : { owner: undefined, name };
	}
	if (callee.kind !== 'member') return undefined;
	const root = helperCallee(callee.object, imports);
	return root && { owner: root.owner ?? root.name, name: callee.name };
}

export class Natures {
	constructor(
		private readonly tags: WaitTags,
		private readonly imports: ImportSet,
	) {}

	/** An object whose members and items never wait, or no object at all. */
	steady(e: Expr): boolean {
		const known = this.known(e);
		return known === 'steady' || (known !== 'object' && this.plain(e));
	}

	private known(e: Expr) {
		return this.tags.nature(e);
	}

	/** Never an object with a default member to wait for. */
	plain(e: Expr): boolean {
		const known = this.known(e);
		if (known) return known === 'plain';
		const source = this.tags.sourceOf(e);
		if (source) return this.plain(source);
		switch (e.kind) {
			case 'cond':
				return this.plain(e.then) && this.plain(e.else);
			case 'as':
				return this.plain(e.operand);
			case 'postfix':
				return e.op !== '!' || this.plain(e.operand);
			case 'id':
				// `undefined`, `this`-less names of the project and the helpers' constants.
				return e.name === 'undefined' || this.imports.helperOf(e.name) !== undefined;
			case 'member':
				return helperCallee(e, this.imports) !== undefined;
			case 'call':
				return this.call(e);
			case 'index':
			case 'new':
			case 'await':
				return false;
			default:
				return true;
		}
	}

	private call(e: Extract<Expr, { kind: 'call' }>): boolean {
		const helper = helperCallee(e.callee, this.imports);
		if (!helper) return false;
		if (PASSES_ON.has(helper.name)) return e.args[0] === undefined || this.plain(e.args[0]);
		if (helper.name === 'unlocked') return e.args[1] === undefined || this.plain(e.args[1]);
		if (helper.name === 'variantCall') {
			const arrow = e.args[0];
			return (
				arrow?.kind === 'arrow' && !Array.isArray(arrow.body) && this.plain(arrow.body as Expr)
			);
		}
		if (helper.name === 'vbFirst') {
			const rest = e.args.at(-1);
			return rest?.kind === 'arrow' && !Array.isArray(rest.body) && this.plain(rest.body as Expr);
		}
		if (['IIf', 'Choose', 'Switch', 'CVar'].includes(helper.name))
			return e.args.every((a) => this.plain(a));
		return !MAY_GIVE_OBJECT.has(helper.name);
	}
}
