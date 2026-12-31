// `new Proxy(target, { get, set, has, deleteProperty, ownKeys })` on an object literal: an object of a
// generated class (substitutes/proxies.ts) with the members of the Dictionary the target is, which
// call the functions of the handler. A function with an `apply` trap is a function that calls it.
// Other traps and handlers that are no literal keep the refusal.
import type * as B from '@babel/types';
import { ownNamesOf } from './globals';
import { declared, type HandFile, type Project } from './files';
import {
	block,
	bindsThis,
	call,
	copyOf,
	find,
	id,
	isFunction,
	keyName,
	rewrite,
	typed,
} from './rewrite';
import { arrow, keyword, support, typeRef } from './support-call';

/** The traps, in the order the class takes them, and how many arguments each is given. */
const TRAPS: Readonly<Record<string, number>> = {
	get: 3,
	set: 4,
	has: 2,
	deleteProperty: 2,
	ownKeys: 1,
};

const record = (): B.TSType =>
	({
		...typeRef('Record'),
		typeParameters: {
			type: 'TSTypeParameterInstantiation',
			params: [keyword('String'), keyword('Any')],
		},
	}) as unknown as B.TSType;

export function proxies(project: Project): void {
	for (const file of project.files) {
		if (ownNamesOf(file).has('Proxy')) continue;
		const handlers = new Handlers(file);
		rewrite(file.program, (n) => {
			if (n.type !== 'NewExpression' || n.callee.type !== 'Identifier') return;
			if (n.callee.name !== 'Proxy' || n.arguments.length !== 2) return;
			const [target, handler] = n.arguments as [B.Expression, B.Expression];
			const traps = handlers.read(handler);
			if (!traps) return;
			const written = traps.has('apply')
				? called(project, file, target, traps)
				: object(project, target, traps);
			if (!written) return;
			project.note(
				file,
				n,
				traps.has('apply')
					? 'A Proxy of a function is a function that calls the apply trap'
					: 'A Proxy of an object is an object of a class with the members of a Dictionary, which call the traps',
			);
			return written;
		});
		handlers.dropUnused();
	}
}

type Traps = Map<string, B.ArrowFunctionExpression>;

/** The handlers a file writes as object literals. */
class Handlers {
	private readonly taken = new Set<string>();

	constructor(private readonly file: HandFile) {}

	read(e: B.Expression): Traps | null {
		let literal: B.Node | null | undefined = e;
		if (e.type === 'Identifier') {
			literal = this.constant(e.name)?.init;
			if (literal) literal = copyOf(literal);
		}
		if (literal?.type !== 'ObjectExpression') return null;
		const out: Traps = new Map();
		for (const p of literal.properties) {
			const name = p.type === 'SpreadElement' ? null : keyName(p);
			const f = p.type === 'ObjectMethod' ? p : p.type === 'ObjectProperty' ? p.value : null;
			if (!name || !f || !isFunction(f) || !(name in TRAPS || name === 'apply')) return null;
			if (f.async || f.generator || (p.type === 'ObjectMethod' && p.kind !== 'method')) return null;
			if (f.params.some((q) => q.type !== 'Identifier') && name !== 'apply') return null;
			const own = find(
				f.body,
				(n): n is B.ThisExpression => n.type === 'ThisExpression',
				(n) => !bindsThis(n),
			);
			if (own.length && f.type !== 'ArrowFunctionExpression') return null;
			const made = {
				...arrow(f.params, f.body),
				loc: f.loc ?? null,
				returnType: f.returnType ?? null,
			};
			out.set(name, made as B.ArrowFunctionExpression);
		}
		if (out.has('apply') && out.size > 1) return null;
		if (e.type === 'Identifier') this.taken.add(e.name);
		return out;
	}

	private constant(name: string): B.VariableDeclarator | undefined {
		const all = find(
			this.file.program,
			(n): n is B.VariableDeclarator =>
				n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.id.name === name,
		);
		return all.length === 1 ? all[0] : undefined;
	}

	/** A constant that only named a handler is nothing the program needs. */
	dropUnused(): void {
		for (const name of this.taken) {
			const uses = find(
				this.file.program,
				(n): n is B.Identifier => n.type === 'Identifier' && n.name === name,
			);
			if (uses.length !== 1) continue;
			const drop = (s: B.Node): B.Node | undefined => {
				if (s.type !== 'VariableDeclaration') return undefined;
				const kept = s.declarations.filter((d) => d.id !== uses[0]);
				if (kept.length === s.declarations.length) return undefined;
				return kept.length ? { ...s, declarations: kept } : ({ type: 'EmptyStatement' } as B.Node);
			};
			rewrite(this.file.program, (n) => drop(n));
		}
	}
}

/** A proxy of an object, its traps as functions that take all the arguments they can be given. */
function object(project: Project, target: B.Expression, traps: Traps): B.Expression {
	const functions = Object.entries(TRAPS).map(([name, count]): B.Expression => {
		const f = traps.get(name);
		if (!f) return { type: 'NullLiteral' } as B.NullLiteral;
		const params = f.params as B.Identifier[];
		while (params.length < count) params.push(id(project.names.fresh('unused')));
		const [first, second] = params;
		if (first) first.typeAnnotation = typed(record());
		if (second && name !== 'ownKeys') second.typeAnnotation = typed(keyword('String'));
		// The receiver is the proxy itself, an object like the target.
		const receiver = params[name === 'get' ? 2 : 3];
		if (receiver && /^[gs]et$/.test(name)) receiver.typeAnnotation = typed(record());
		(f as { returnType?: B.Node | null }).returnType = null;
		return f;
	});
	return support('ProxyNew', [target, ...functions], record());
}

/** A proxy of a function of the program: `(a, b) => trap(f, undefined, [a, b])`. */
function called(
	project: Project,
	{ program }: HandFile,
	target: B.Expression,
	traps: Traps,
): B.Expression | null {
	const trap = traps.get('apply');
	if (!trap || target.type !== 'Identifier') return null;
	const isImported = program.body.some(
		(s) =>
			s.type === 'ImportDeclaration' &&
			s.specifiers.some(
				(x) =>
					x.type === 'ImportSpecifier' &&
					x.local.name === target.name &&
					x.imported.type === 'Identifier' &&
					x.imported.name === target.name,
			),
	);
	const f = isImported
		? project.functionNamed(target.name)
		: program.body
				.map(declared)
				.find((d) => d.type === 'FunctionDeclaration' && d.id?.name === target.name);
	if (f?.type !== 'FunctionDeclaration' || f.params.some((p) => p.type !== 'Identifier'))
		return null;
	const [self, given] = [trap.params[1], trap.params[2]];
	if (
		self?.type === 'Identifier' &&
		find(trap.body, (n): n is B.Identifier => n.type === 'Identifier' && n.name === self.name)
			.length
	)
		return null;
	if (given?.type === 'Identifier')
		given.typeAnnotation = typed({
			type: 'TSArrayType',
			elementType: keyword('Any'),
		} as B.TSArrayType);
	const params = f.params.map((p) => ({
		...copyOf(p as B.Identifier),
		name: project.names.fresh('arg'),
	}));
	// The trap takes the function by its name.
	const first = trap.params[0];
	if (first?.type === 'Identifier') {
		const { name } = first;
		rewrite(trap, (n, parent, key) => {
			if (n.type !== 'Identifier' || n.name !== name || key === 'params') return;
			const { computed } = (parent ?? {}) as { computed?: boolean };
			return (key === 'property' || key === 'key') && !computed ? undefined : id(target.name);
		});
	}
	const list = {
		type: 'ArrayExpression',
		elements: params.map((p) => id(p.name)),
	} as B.ArrayExpression;
	const run =
		trap.params.length > 2
			? call({ ...trap, params: [given] } as B.Expression, [list])
			: call({ ...trap, params: [] } as B.Expression);
	return arrow(params, block([{ type: 'ReturnStatement', argument: run } as B.ReturnStatement]));
}
