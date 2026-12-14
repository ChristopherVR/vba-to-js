// Readable TypeScript can release a local deterministically when its object never
// leaves that storage. Decline aliases rather than guessing about a last reference.
import { forEachChild, type Expression, type Statement } from 'vba-interpreter/lang';
import type {
	BoundModule,
	BoundProcedure,
	BoundProgram,
	VariableSymbol,
} from 'vba-interpreter/semantic';

type Node = Parameters<typeof forEachChild>[0];
type Path = { node: Node; parent?: Node; outer?: Node };

/** Walk each node once, retaining the two ancestors needed for array field accesses. */
function* nodes(proc: BoundProcedure): Generator<Path> {
	const pending: Path[] = [{ node: proc.declaration }];
	while (pending.length) {
		const path = pending.pop()!;
		yield path;
		const { node, parent } = path;
		forEachChild(node, (child) =>
			pending.push({ node: child, parent: node, ...(parent && { outer: parent }) }),
		);
	}
}

/** Class_Initialize must not publish Me, directly or through another instance member. */
function confinedClass(bound: BoundProgram, module: BoundModule): boolean {
	if (!module.groups.get('class_terminate')?.method) return false;
	for (const name of ['class_initialize', 'class_terminate']) {
		const hook = module.groups.get(name)?.method;
		if (!hook) continue;
		for (const { node } of nodes(hook)) {
			if (node.kind === 'Me' || node.kind === 'RaiseEvent' || node.kind === 'End') return false;
			if (node.kind !== 'Name') continue;
			const b = bound.binding(node as Expression);
			if (b?.kind === 'procedure' && b.group.module === module) return false;
		}
	}
	return true;
}

/** Uses that cannot retain a reference or invoke an instance method. */
function confinedUse(path: Path, variable: VariableSymbol, module: BoundModule): boolean {
	let operand = path.node;
	let parent = path.parent as Expression | Statement | undefined;
	if (variable.type.kind === 'array') {
		if (parent?.kind !== 'CallOrIndex' || parent.target !== operand) return false;
		operand = parent;
		parent = path.outer as Expression | Statement | undefined;
	} else if (parent?.kind === 'Assignment' && parent.target === operand) {
		const rhs = parent.value;
		return (
			parent.assignment === 'Set' &&
			(rhs.kind === 'NothingLiteral' ||
				(rhs.kind === 'New' && rhs.type.name.toLowerCase() === module.name.toLowerCase()))
		);
	}
	if (parent?.kind === 'Binary' && parent.operator === 'Is') {
		return (parent.left === operand ? parent.right : parent.left).kind === 'NothingLiteral';
	}
	if (parent?.kind !== 'MemberAccess' || parent.object !== operand) return false;
	const member = module.members.get(parent.member.name.toLowerCase());
	return (
		!!member &&
		'kind' in member &&
		member.kind === 'variable' &&
		member.isPublic &&
		member.type.kind === 'scalar'
	);
}

/** End bypasses normal cleanup even in the callers of the procedure containing End. */
function mayEnd(proc: BoundProcedure): boolean {
	const reachable = new Set([proc]);
	for (const current of reachable) {
		if (current.facts.hasEnd) return true;
		for (const callee of current.facts.callees) reachable.add(callee);
	}
	return false;
}

export function ownedLocals(bound: BoundProgram, proc: BoundProcedure): Set<VariableSymbol> {
	const candidates = new Map<VariableSymbol, BoundModule>();
	for (const local of proc.locals) {
		const type = local.type;
		if (local.scope !== 'local' || local.withEvents || local.implicit) continue;
		if (type.kind === 'array' && (!type.fixed || !local.isNew)) continue;
		const element = type.kind === 'array' ? type.element : type;
		if (element.kind !== 'object' || !element.classModule) continue;
		const module = bound.module(element.classModule);
		if (module && confinedClass(bound, module)) candidates.set(local, module);
	}
	if (candidates.size === 0 || mayEnd(proc)) return new Set();
	for (const path of nodes(proc)) {
		if (path.node.kind !== 'Name') continue;
		const b = bound.binding(path.node as Expression);
		if (b?.kind !== 'variable') continue;
		const module = candidates.get(b.symbol);
		if (module && !confinedUse(path, b.symbol, module)) candidates.delete(b.symbol);
	}
	return new Set(candidates.keys());
}
