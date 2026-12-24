// What a loop header or a With block can read again instead of keeping: whether the statements it
// runs over leave a variable alone.
import type { Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type { BoundProgram, StaticType } from 'vba-interpreter/semantic';
import type { BodyTranslator } from './body';

export const literalNumber = (e: Expression): number | undefined => {
	if (e.kind === 'NumberLiteral') return e.value;
	if (e.kind === 'Unary' && e.operator === '-' && e.operand.kind === 'NumberLiteral')
		return -e.operand.value;
	return undefined;
};

/** A readable name for a With subject: its last name, lower camel case. */
export function withName(e: Expression): string {
	let n: Expression = e;
	for (;;) {
		if (n.kind === 'CallOrIndex') n = n.target;
		else if (n.kind === 'Paren') n = n.expression;
		else break;
	}
	const name =
		n.kind === 'MemberAccess'
			? n.member.name
			: n.kind === 'Name'
				? n.name.name
				: n.kind === 'New'
					? (n.type.parts.at(-1)?.name ?? 'item')
					: 'item';
	return name.charAt(0).toLowerCase() + name.slice(1);
}

/** The variables a statement other than an assignment gives a new value. */
export function rewritten(s: Statement): readonly Expression[] {
	switch (s.kind) {
		case 'ReDim':
			return s.clauses.map((c) => c.target);
		case 'Erase':
		case 'Input':
			return s.targets;
		case 'MidAssignment':
		case 'LineInput':
		case 'Get':
		case 'LSet':
		case 'RSet':
			return [s.target];
		case 'For':
			return [s.counter];
		case 'ForEach':
			return [s.element];
		default:
			return [];
	}
}

/**
 * Whether a loop bound can be read each pass: a literal, a constant or a variable that nothing the
 * body runs assigns, and not the loop's own `counter`.
 */
export function isStable(
	e: Expression,
	loopBody: readonly Statement[],
	body: BodyTranslator,
	counter?: Expression,
): boolean {
	if (e.kind === 'NumberLiteral' || e.kind === 'StringLiteral') return true;
	if (e.kind === 'Unary' && e.operand.kind === 'NumberLiteral') return true;
	if (e.kind !== 'Name') return false;
	const b = body.ctx.bound.binding(e);
	if (!b) return false;
	if (b.kind === 'const' || b.kind === 'enumMember') return true;
	if (b.kind !== 'variable' && b.kind !== 'param') return false;
	const symbol = b.symbol;
	// A procedure the body calls can assign a variable of the module.
	if (
		b.kind === 'variable' &&
		b.symbol.scope !== 'local' &&
		b.symbol.usage.written &&
		runsProjectCode(body.ctx.bound, loopBody)
	)
		return false;
	const isIt = (target: Expression): boolean => {
		const t = body.ctx.bound.binding(target);
		return !!t && 'symbol' in t && t.symbol === symbol;
	};
	let written = !!counter && isIt(counter);
	const visit = (n: Statement | Expression): void => {
		if (written) return;
		if (n.kind === 'Assignment' && isIt(n.target)) written = true;
		if (rewritten(n as Statement).some(isIt)) written = true;
		if ((n.kind === 'Call' || n.kind === 'CallOrIndex') && symbol.usage.passedByRef) written = true;
		forEachChild(n as never, visit as never);
	};
	for (const s of loopBody) visit(s);
	return !written;
}

/** Whether a member needs no procedure: a variable of a class, or what a Collection has. */
function isField(bound: BoundProgram, object: StaticType, name: string): boolean {
	if (object.kind !== 'object') return false;
	if (!object.classModule) return object.className?.toLowerCase() === 'collection';
	const m = bound.module(object.classModule)?.members.get(name.toLowerCase());
	return !!m && 'kind' in m && m.kind === 'variable';
}

/** Whether a body may run a procedure of the project, by name or through an object. */
export function runsProjectCode(bound: BoundProgram, body: readonly Statement[]): boolean {
	const classes = bound.modules.some((m) => m.perInstance);
	let found = false;
	const visit = (n: Statement | Expression): void => {
		if (found) return;
		if (n.kind === 'RaiseEvent' || n.kind === 'Call' || n.kind === 'CallOrIndex') {
			const inv = n.kind === 'RaiseEvent' ? undefined : bound.invocation(n);
			found = !inv || inv.kind === 'call' || (classes && inv.kind === 'member');
		} else if (n.kind === 'MemberAccess' || (n.kind === 'Name' && 'name' in n)) {
			const b = bound.binding(n);
			found =
				b?.kind === 'procedure' ||
				(classes && b?.kind === 'member' && !isField(bound, b.objectType, b.name));
		}
		forEachChild(n as never, visit as never);
	};
	for (const s of body) visit(s);
	return found;
}
