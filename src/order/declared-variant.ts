// `Set x = value` where the value is no object: Excel raises error 13 when `x` is declared a Variant,
// and 424 for an object, or a place found only when the program runs.
import type { Expression } from 'vba-interpreter/lang';
import type { BoundProgram, VariableSymbol } from 'vba-interpreter/semantic';
import { isStorage } from './single-store';

/** Whether `target` is a variable, an element or a field declared as a Variant. */
export function isDeclaredVariant(bound: BoundProgram, target: Expression): boolean {
	if (bound.typeOf(target).kind !== 'variant') return false;
	if (target.kind === 'CallOrIndex')
		return (
			bound.invocation(target)?.kind === 'index' && bound.typeOf(target.target).kind === 'array'
		);
	const b = bound.binding(target);
	// A name declared nowhere is a Variant of the procedure, unless the application has it.
	const undeclared = b?.kind === 'implicit' || (b?.kind === 'dynamic' && !!b.fallback);
	return isStorage(b) || undeclared || classVariable(bound, target)?.type.kind === 'variant';
}

/**
 * The variable of a class of the project that `object.Member` names, known before the program runs.
 * The binder gives the type of any member as Variant; the variable has the one it is declared with.
 */
export function classVariable(bound: BoundProgram, e: Expression): VariableSymbol | undefined {
	if (e.kind !== 'MemberAccess') return undefined;
	const receiver = e.object ?? bound.withBlock(e)?.statement.object;
	const type = receiver && bound.typeOf(receiver);
	const module = type?.kind === 'object' && type.classModule && bound.module(type.classModule);
	const name = e.member.name.toLowerCase();
	if (!module) return undefined;
	return module.variables.find((v) => v.isPublic && v.name.toLowerCase() === name);
}
