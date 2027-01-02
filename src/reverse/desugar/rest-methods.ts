// `add(sku, qty = 1, ...tags)` of a class: VBA has no ParamArray after an optional parameter, and
// passes no array on as separate arguments (`list.add(...xs)`). The rest parameter of such a method
// is one array then, and each call of it packs its items.
import type * as B from '@babel/types';
import { plain } from '../array-changes';
import type { Project } from './files';
import { membersOf, Receivers, type Holder } from './receivers';
import { find, keyName } from './rewrite';

type Method = B.ClassMethod | B.TSDeclareMethod | B.TSMethodSignature;
type Call = B.CallExpression | B.OptionalCallExpression;

/** The methods of a name in classes and interfaces that extend or implement each other. */
interface Family {
	readonly name: string;
	readonly methods: { readonly holder: Holder; readonly m: Method }[];
	readonly calls: Call[];
	/** Where the rest parameter is; -1 for none, or when the methods do not agree. */
	from: number;
}

/** Methods of the library that take any number of arguments: a call may mean one of those. */
const LIBRARY = new Set(['push', 'unshift', 'concat', 'splice', 'log', 'warn', 'error', 'info']);

const isCall = (n: B.Node): n is Call =>
	n.type === 'CallExpression' || n.type === 'OptionalCallExpression';

const isMethod = (n: B.Node): n is Method =>
	/^(?:ClassMethod|TSDeclareMethod|TSMethodSignature)$/.test(n.type) &&
	(n as B.ClassMethod).kind !== 'constructor';

const paramsOf = (m: Method): B.Node[] =>
	(m.type === 'TSMethodSignature' ? m.parameters : m.params) as B.Node[];

const isOptional = (p: B.Node): boolean =>
	p.type === 'AssignmentPattern' || (p.type === 'Identifier' && p.optional === true);

const restOf = (m: Method): B.RestElement | null => {
	const last = paramsOf(m).at(-1);
	return last?.type === 'RestElement' && last.argument.type === 'Identifier' ? last : null;
};

const place = (m: Method): number => (restOf(m) ? paramsOf(m).length - 1 : -1);

const spread = (n: Call): number => n.arguments.findIndex((a) => a.type === 'SpreadElement');

class RestMethods {
	private readonly receivers: Receivers;
	private readonly families = new Map<string, Family[]>();

	constructor(private readonly project: Project) {
		this.receivers = new Receivers(project);
		for (const holder of this.receivers.holders)
			for (const m of membersOf(holder)) {
				const name = isMethod(m) ? keyName(m) : null;
				if (name !== null) this.join(name, holder, m as Method);
			}
	}

	apply(): void {
		const unknown = new Map<string, Call[]>();
		for (const { program } of this.project.files)
			for (const n of find(program, isCall)) {
				const c = n.callee;
				if ((c.type !== 'MemberExpression' && c.type !== 'OptionalMemberExpression') || c.computed)
					continue;
				const name = keyName({ key: c.property } as B.Node) ?? '';
				const all = this.families.get(name);
				if (!all?.some((f) => f.from >= 0)) continue;
				const on = this.receivers.of(c.object);
				if (on === 'other' || (!on && this.isLiteral(c.object))) continue;
				const found = on && this.receivers.declaring(on, name);
				const family = all.find((f) => f.methods.some(({ m }) => m === found?.m));
				if (family) family.calls.push(n);
				else unknown.set(name, [...(unknown.get(name) ?? []), n]);
			}
		for (const [name, all] of this.families) {
			const open = unknown.get(name) ?? [];
			// A call on something of an unknown class is one of the only method there is.
			const same = new Set(all.map((f) => f.from)).size === 1 && !LIBRARY.has(name);
			const least = Math.min(...all.flatMap((f) => (f.from < 0 ? [] : [f.from])));
			if (!same && open.some((n) => n.arguments.length > least)) continue;
			if (same) {
				const [first] = all;
				first?.calls.push(...open, ...all.slice(1).flatMap((f) => f.calls));
				first?.methods.push(...all.slice(1).flatMap((f) => f.methods));
				if (first) this.pack(first);
			} else for (const f of all) this.pack(f);
		}
	}

	/** Whether a name is that of an object written out, which is of no class: `const _ = {}`. */
	private isLiteral(e: B.Node): boolean {
		const d = this.receivers.declaredAs(e);
		return !!d?.init && !d.type && plain(d.init).type === 'ObjectExpression';
	}

	/** Puts a method with those of the classes above and below its own. */
	private join(name: string, holder: Holder, m: Method): void {
		const above = this.above(holder);
		const all = this.families.get(name) ?? [];
		const mine = all.filter((f) =>
			f.methods.some((o) => above.has(o.holder) || this.above(o.holder).has(holder)),
		);
		const methods = [...mine.flatMap((f) => f.methods), { holder, m }];
		const places = new Set(methods.map((o) => place(o.m)));
		const from = places.size === 1 ? ([...places][0] as number) : -1;
		this.families.set(name, [
			...all.filter((f) => !mine.includes(f)),
			{ name, methods, calls: [], from },
		]);
	}

	private above(h: Holder, out = new Set<Holder>()): Set<Holder> {
		if (out.has(h)) return out;
		out.add(h);
		for (const b of this.receivers.bases(h)) this.above(b, out);
		return out;
	}

	private pack({ name, methods, calls, from }: Family): void {
		if (from < 0 || calls.some((n) => spread(n) >= 0 && spread(n) < from)) return;
		const isNeeded =
			calls.some((n) => spread(n) >= 0) ||
			methods.some(({ m }) => paramsOf(m).slice(0, from).some(isOptional));
		if (!isNeeded) return;
		for (const { m } of methods) this.declare(name, m, from);
		for (const n of calls) {
			if (n.arguments.length <= from) continue;
			const items = n.arguments.slice(from);
			n.arguments = [
				...n.arguments.slice(0, from),
				{ type: 'ArrayExpression', elements: items } as unknown as B.ArrayExpression,
			];
		}
	}

	private declare(name: string, m: Method, from: number): void {
		const rest = restOf(m) as B.RestElement;
		const own = rest.argument as B.Identifier;
		const type = rest.typeAnnotation ?? own.typeAnnotation ?? null;
		const param = { ...own, typeAnnotation: type } as B.Identifier;
		paramsOf(m)[from] =
			m.type === 'ClassMethod'
				? ({
						type: 'AssignmentPattern',
						left: param,
						right: { type: 'ArrayExpression', elements: [] },
						loc: rest.loc,
					} as unknown as B.AssignmentPattern)
				: { ...param, optional: true };
		const file = this.project.files.find(
			(f) => find(f.program, (n): n is Method => n === m).length,
		);
		if (file)
			this.project.note(
				file,
				rest,
				`VBA can have no ParamArray here: the rest parameter of ${name} is one array argument, and each call passes its items as an array`,
			);
	}
}

/** Makes the rest parameters of methods arrays where VBA can have no ParamArray for them. */
export function restMethods(project: Project): void {
	const isRest = (n: B.Node): n is Method => isMethod(n) && !!restOf(n);
	if (project.files.some(({ program }) => find(program, isRest).length))
		new RestMethods(project).apply();
}
