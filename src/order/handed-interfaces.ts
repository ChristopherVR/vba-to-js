// `Dim s As IShape: shapes.Add s`, then `For Each v In shapes: v.Area`: an object handed over as an
// IShape still answers to the members of the interface when the call is late-bound, which it does
// not when it was only ever held as its own class (error 438).
import type { Argument, Expression, Statement } from 'vba-interpreter/lang';
import { forEachChild } from 'vba-interpreter/lang';
import type { BoundModule, BoundProgram, StaticType } from 'vba-interpreter/semantic';

type Node = Statement | Expression;

const found = new WeakMap<BoundProgram, ReadonlySet<BoundModule>>();

const classOf = (type: StaticType | undefined): string | null =>
	type?.kind === 'object' ? type.classModule : null;

/** The interfaces some expression has as its type where an Object or a Variant takes the value. */
export function handedInterfaces(bound: BoundProgram): ReadonlySet<BoundModule> {
	let handed = found.get(bound);
	if (!handed) {
		handed = collect(bound);
		found.set(bound, handed);
	}
	return handed;
}

function collect(bound: BoundProgram): ReadonlySet<BoundModule> {
	const interfaces = new Set(bound.modules.flatMap((m) => m.implements));
	const out = new Set<BoundModule>();
	if (!interfaces.size) return out;
	const hand = (e: Expression | null | undefined): void => {
		const name = e && classOf(bound.typeOf(e));
		const module = name ? bound.module(name) : null;
		if (module && interfaces.has(module)) out.add(module);
	};
	const visit = (n: Node): void => {
		if (n.kind === 'Assignment') {
			if (n.assignment === 'Set' && !classOf(bound.typeOf(n.target))) hand(n.value);
		} else if ((n.kind === 'Call' || n.kind === 'CallOrIndex') && !looksOnly(bound, n)) {
			const typed = typedArguments(bound, n);
			for (const { value } of n.args) if (value && !typed.has(value)) hand(value);
		} else if (n.kind === 'RaiseEvent') for (const { value } of n.args) hand(value);
		forEachChild(n as never, visit as never);
	};
	for (const p of bound.procedures()) for (const s of p.declaration.body) visit(s);
	return out;
}

/** The library functions that give one of their arguments back, or hand it to a member. */
const PASSES_ON = new Set(['array', 'callbyname', 'choose', 'iif', 'switch']);

/** Whether a call only looks at its arguments, as `TypeName(s)` does. */
function looksOnly(bound: BoundProgram, n: Node): boolean {
	const callee = n.kind === 'Call' ? n.callee : n.kind === 'CallOrIndex' ? n.target : undefined;
	const b = callee && bound.binding(callee);
	return b?.kind === 'libraryFunction' && !PASSES_ON.has(b.entry.name.toLowerCase());
}

/** The arguments a parameter declared with a class of the project takes. */
function typedArguments(
	bound: BoundProgram,
	n: Node & { readonly args: readonly Argument[] },
): ReadonlySet<Expression> {
	const out = new Set<Expression>();
	const inv = bound.invocation(n as Expression);
	const callee = inv?.kind === 'call' ? inv.group.reader : undefined;
	if (inv?.kind !== 'call' || !callee) return out;
	inv.site.params.forEach((arg, i) => {
		if (arg?.expression && classOf(callee.params[i]?.type)) out.add(arg.expression);
	});
	return out;
}
