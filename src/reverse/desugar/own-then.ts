// `command.then(next)` of a class of the program: a method of its own with the name of one that
// promises have. It gets a name of its own, so that no pass takes its object for a promise.
import type * as B from '@babel/types';
import type { Project } from './files';
import { isMember, memberName, Methods } from './methods';
import { membersOf, type Holder } from './receivers';
import { find, id, keyName } from './rewrite';

const PROMISED = /^(?:then|catch|finally)$/;

/** Whether a class or an interface means its objects to be awaited. */
const isPromise = (h: Holder): boolean =>
	(h.type === 'ClassDeclaration' || h.type === 'ClassExpression') &&
	[...(h.implements ?? []), { expression: h.superClass }].some((i) => {
		const e = (i as { expression?: B.Node | null }).expression;
		return e?.type === 'Identifier' && /^Promise(?:Like)?$/.test(e.name);
	});

export function ownThen(project: Project): void {
	const isOwn = (n: B.Node): n is B.ClassMethod | B.TSMethodSignature =>
		/^(?:ClassMethod|TSDeclareMethod|TSMethodSignature)$/.test(n.type) &&
		PROMISED.test(keyName(n) ?? '');
	if (!project.files.some(({ program }) => find(program, isOwn).length)) return;
	const methods = new Methods(project);
	const own = new Set<B.Node>();
	for (const h of methods.receivers.holders)
		if (!isPromise(h)) for (const m of membersOf(h)) if (isOwn(m)) own.add(m);
	const names = new Map<string, string>();
	const nameFor = (name: string): string => {
		const known = names.get(name) ?? project.names.fresh(`${name}Do`);
		names.set(name, known);
		return known;
	};
	const uses = project.files.flatMap(({ program }) =>
		find(program, isMember).filter((e) => {
			const found = PROMISED.test(memberName(e) ?? '') ? methods.of(e) : null;
			return !!found && own.has(found.m);
		}),
	);
	for (const e of uses) e.property = id(nameFor(memberName(e) as string));
	for (const m of own) (m as B.ClassMethod).key = id(nameFor(keyName(m) as string));
}
