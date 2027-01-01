// Rest parameters that cannot be a ParamArray: one that a call spreads an array into (`sum(...xs)`),
// and one after an optional parameter, which VBA does not allow. Such a parameter is one array
// argument, and each call packs its items into an array.
import type * as B from '@babel/types';
import type { Made } from './desugar/rewrite';
import { vbaIdentifier } from './own-names';
import type { ExpressionWriter } from './expressions';
import type { ModuleContext } from './context';
import { declaredFunction, visitAll } from './function-shape';
import { isValue } from './value-functions';

const isOptional = (p: B.Node): boolean =>
	p.type === 'AssignmentPattern' || (p.type === 'Identifier' && p.optional === true);

const isUndefined = (a: B.Node): boolean => a.type === 'Identifier' && a.name === 'undefined';

/** Whether a rest parameter follows an optional one. */
export const restAfterOptional = (params: readonly B.Node[]): boolean =>
	params.at(-1)?.type === 'RestElement' && params.some(isOptional);

/** What a ParamArray can do where it stands; VBA lets no procedure take one ByRef. */
const IN_PLACE: ReadonlySet<string> = new Set([
	...['filter', 'reduce', 'forEach', 'some', 'every', 'find', 'findIndex'],
]);

/** Whether the function does more with its rest parameter than read the items in place. */
export function passesOn(rest: B.RestElement, body: B.Node): boolean {
	if (rest.argument.type !== 'Identifier') return false;
	const { name } = rest.argument;
	let uses = 0;
	let inPlace = 0;
	const isIt = (n: B.Node): boolean =>
		n.type === 'MemberExpression' && n.object.type === 'Identifier' && n.object.name === name;
	visitAll([body], (n) => {
		if (n.type === 'Identifier' && n.name === name) uses++;
		const { object, property, computed } = n as B.MemberExpression;
		// (`args[i] ?? ''` may read past the end: a procedure that takes the array does that.)
		if (isIt(n) && (n as Made).loose) uses++;
		const reads =
			(n.type === 'MemberExpression' &&
				object.type === 'Identifier' &&
				object.name === name &&
				(computed || (property.type === 'Identifier' && IN_PLACE.has(property.name)))) ||
			(n.type === 'ForOfStatement' && n.right.type === 'Identifier' && n.right.name === name);
		if (reads) inPlace++;
	});
	return uses > inPlace;
}

type FunctionOf = (callee: B.Node) => B.FunctionDeclaration | null;

/** The functions of a module as another file names them: `sum`, imported, or `lib.sum`. */
function importedFrom(
	user: readonly B.Statement[],
	body: readonly B.Statement[],
	ctx: ModuleContext,
): FunctionOf {
	const modules = new Set(
		ctx.program.files.flatMap((m) =>
			m.source.program?.body === body ? [m.name.toLowerCase()] : [],
		),
	);
	const names = new Map<string, string>();
	const spaces = new Set<string>();
	for (const s of user) {
		if (s.type !== 'ImportDeclaration') continue;
		const from = s.source.value.replace(/^.*\//, '');
		if (!modules.has(from.toLowerCase())) continue;
		for (const x of s.specifiers)
			if (x.type === 'ImportNamespaceSpecifier') spaces.add(x.local.name);
			else if (x.type === 'ImportSpecifier')
				names.set(x.local.name, x.imported.type === 'Identifier' ? x.imported.name : '');
	}
	return (callee) => {
		if (callee.type === 'Identifier')
			return names.has(callee.name) ? declaredFunction(body, names.get(callee.name) ?? '') : null;
		if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier') return null;
		if (!spaces.has(callee.object.name) || callee.property.type !== 'Identifier') return null;
		return declaredFunction(body, callee.property.name);
	};
}

const packedCache = new WeakMap<readonly B.Statement[], Set<B.Node>>();

/** The rest parameters of the module's functions that take one array argument. */
export function packedRests(body: readonly B.Statement[], ctx: ModuleContext): Set<B.Node> {
	const known = packedCache.get(body);
	if (known) return known;
	const out = new Set<B.Node>();
	for (const s of body) {
		const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
		if (
			d.type === 'FunctionDeclaration' &&
			(restAfterOptional(d.params) || (d.params.at(-1)?.type === 'RestElement' && isValue(d, ctx)))
		)
			out.add(d.params.at(-1) as B.Node);
	}
	const spreads = (from: readonly B.Statement[], functionOf: FunctionOf): void =>
		visitAll(from, (n) => {
			if (n.type !== 'CallExpression') return;
			const fn = functionOf(n.callee);
			const rest = fn?.params.at(-1);
			if (rest?.type !== 'RestElement') return;
			const first = (fn as B.FunctionDeclaration).params.length - 1;
			if (n.arguments.some((a, i) => i >= first && a.type === 'SpreadElement')) out.add(rest);
		});
	spreads(body, (callee) =>
		callee.type === 'Identifier' ? declaredFunction(body, callee.name) : null,
	);
	for (const other of new Set(ctx.program.files.map((m) => m.source.program?.body ?? [])))
		if (other !== body) spreads(other, importedFrom(other, body, ctx));
	packedCache.set(body, out);
	return out;
}

/** The module's own or imported function that `callee` names, with the module's statements. */
function target(
	ctx: ModuleContext,
	callee: B.Node,
): { readonly body: readonly B.Statement[]; readonly fn: B.FunctionDeclaration } | null {
	let name = '';
	let module: string | undefined;
	if (callee.type === 'Identifier') {
		const from = ctx.imported.get(callee.name);
		name = from?.name ?? callee.name;
		module = from?.module;
	} else if (
		callee.type === 'MemberExpression' &&
		callee.object.type === 'Identifier' &&
		callee.property.type === 'Identifier'
	) {
		module = ctx.namespaces.get(callee.object.name);
		if (module === undefined) return null;
		name = callee.property.name;
	} else return null;
	const info = module === undefined ? ctx.info : ctx.program.modules.get(module.toLowerCase());
	const body = info?.source.program?.body ?? [];
	const fn = declaredFunction(body, name);
	return fn && { body, fn };
}

/** The arguments of a call whose rest parameter is one array, or null for any other call. */
export function packedArguments(
	x: ExpressionWriter,
	callee: B.Node,
	list: readonly B.Node[],
): string | null {
	const called = target(x.ctx, callee);
	const rest = called?.fn.params.at(-1);
	if (!called || rest?.type !== 'RestElement' || !packedRests(called.body, x.ctx).has(rest))
		return null;
	const from = called.fn.params.length - 1;
	const before = list.slice(0, from);
	const items = { type: 'ArrayExpression', elements: list.slice(from) } as B.ArrayExpression;
	const packed = x.sub.spread.array(items).text;
	// An omitted argument before the array: it is passed by name.
	const omits = before.length < from || before.some(isUndefined);
	const array =
		omits && rest.argument.type === 'Identifier'
			? `${vbaIdentifier(rest.argument.name)}:=${packed}`
			: packed;
	return [x.calls.args(before), array].filter((t) => t !== '').join(', ');
}
