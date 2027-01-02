// `interface Rule { name: string; test(v: number): boolean }` is the interface of a class in VBA. An
// object that is put together from others, `{ ...base, test }`, has no class that could be written
// for it: it is a Dictionary that holds functions. Where the program makes such objects of a type, and
// none of its objects needs a `this`, the type says so: `test: (v: number) => boolean`.
import type * as B from '@babel/types';
import { isActing } from '../acting-types';
import type { Project } from './files';
import { fittingType } from './fitting';
import { bodyOf } from './object-members';
import { typeOfPlace } from './object-places';
import { Receivers } from './receivers';
import { find, keyName, rewrite } from './rewrite';

type Body = B.TSInterfaceBody | B.TSTypeLiteral;

const membersOf = (t: Body): B.TSTypeElement[] =>
	t.type === 'TSInterfaceBody' ? t.body : t.members;

const isSpread = (p: B.Node): p is B.SpreadElement => p.type === 'SpreadElement';

const isMethod = (m: B.Node): m is B.TSMethodSignature => m.type === 'TSMethodSignature';

const usesThis = (o: B.ObjectExpression): boolean =>
	find(o, (n): n is B.ThisExpression | B.Super => n.type === 'ThisExpression' || n.type === 'Super')
		.length > 0;

export function functionRecords(project: Project): void {
	const open = project.files.some(({ program }) =>
		find(program, (n): n is B.ObjectExpression => n.type === 'ObjectExpression').some((o) =>
			o.properties.some(isSpread),
		),
	);
	if (!open) return;
	const receivers = new Receivers(project, true);
	const made = objectsOf(project, receivers);
	for (const [body, all] of made) {
		const isCopy = (o: B.ObjectExpression): boolean => {
			// (`{ ...rule, name }` of one rule is a copy that its class makes: copied-objects.ts.)
			const [first, ...rest] = o.properties;
			const from = first && isSpread(first) ? receivers.of(first.argument) : null;
			if (!from || from === 'other' || rest.some(isSpread)) return false;
			if (from !== body && !('body' in from && from.body === body)) return false;
			const names = new Set(membersOf(body).map(keyName));
			return rest.every((p) => names.has(keyName(p)));
		};
		if (!all.some((o) => o.properties.some(isSpread) && !isCopy(o))) continue;
		if (all.some(usesThis) || !isPlain(body) || isClassLike(project, body)) continue;
		asFields(body);
	}
}

/** The literals of the program by the type with methods that each is of. */
function objectsOf(project: Project, receivers: Receivers): Map<Body, B.ObjectExpression[]> {
	const out = new Map<Body, B.ObjectExpression[]>();
	for (const { program } of project.files) {
		const walk = (n: B.Node, around: readonly B.Node[]): void => {
			if (n.type === 'ObjectExpression') {
				const t = typeOfPlace(project, n, around) ?? fittingType(project, n);
				const bodies = new Set([bodyOf(project, t)]);
				// `{ ...rule, extra: 1 }` without a type has the functions of the rule.
				if (!t)
					for (const p of n.properties) {
						const from = isSpread(p) ? receivers.of(p.argument) : null;
						if (from && from !== 'other')
							bodies.add(
								from.type === 'TSInterfaceDeclaration'
									? from.body
									: from.type === 'TSTypeLiteral'
										? from
										: null,
							);
					}
				for (const body of bodies)
					if (body && isActing(body)) out.set(body, [...(out.get(body) ?? []), n]);
			}
			const inside = [...around, n];
			rewrite(n, (c) => {
				walk(c, inside);
				return false;
			});
		};
		walk(program, []);
	}
	return out;
}

/** Whether all that the type declares is values and methods of which each has a name of its own. */
function isPlain(body: Body): boolean {
	const names = membersOf(body).map((m) =>
		m.type === 'TSPropertySignature' || (isMethod(m) && (m.kind ?? 'method') === 'method')
			? keyName(m)
			: null,
	);
	return names.every((n) => n !== null) && new Set(names).size === names.length;
}

/** Whether a class has the methods, or another interface is made from this one or it from another. */
function isClassLike(project: Project, body: Body): boolean {
	const methods = membersOf(body).flatMap((m) => (isMethod(m) && !m.optional ? [keyName(m)] : []));
	const classes = project.classes().some(({ node }) => {
		const own = new Set(node.body.body.map((m) => keyName(m)));
		return methods.length > 0 && methods.every((m) => own.has(m));
	});
	if (classes) return true;
	return project.files.some(({ program }) => {
		const all = find(
			program,
			(n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration',
		);
		const name = all.find((d) => d.body === body)?.id.name;
		return all.some(
			(d) =>
				(d.body === body && !!d.extends?.length) ||
				d.extends?.some(
					(x) =>
						x.type === 'TSExpressionWithTypeArguments' &&
						x.expression.type === 'Identifier' &&
						x.expression.name === name,
				),
		);
	});
}

function asFields(body: Body): void {
	const all = membersOf(body);
	for (const [i, m] of all.entries()) {
		if (!isMethod(m)) continue;
		const { key, optional, parameters, typeAnnotation, typeParameters, loc } = m;
		const type = { type: 'TSFunctionType', parameters, typeAnnotation, typeParameters };
		all[i] = {
			...{ type: 'TSPropertySignature', key, optional, computed: false, loc },
			typeAnnotation: { type: 'TSTypeAnnotation', typeAnnotation: type },
		} as unknown as B.TSPropertySignature;
	}
}
