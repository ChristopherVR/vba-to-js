// TypeScript takes an object for an interface when it has what the interface asks for; VBA takes it
// only when its class says `Implements`, or as an Object. A class that fits an interface with methods
// and does not name it is found here, and a literal that fits one has its type.
import type * as B from '@babel/types';
import { isActing } from '../acting-types';
import { isMarkedWide, markWide, wideInterfaces } from '../wide-interfaces';
import type { ClassPlace, Project } from './files';
import { find, id, isFunction, keyName } from './rewrite';

/** What an object has under a name: a method, with its parameters, or a value. */
type Has = { readonly params: readonly B.Node[] } | 'value';

const typeOf = (p: B.Node | undefined): string => {
	const own = p?.type === 'AssignmentPattern' ? p.left : p;
	const t = (own as B.Identifier | undefined)?.typeAnnotation;
	const type = t?.type === 'TSTypeAnnotation' ? t.typeAnnotation.type : '';
	return /^TS(?:Number|String|Boolean)Keyword$/.test(type) ? type : '';
};

const isNeeded = (p: B.Node): boolean =>
	p.type !== 'AssignmentPattern' && p.type !== 'RestElement' && !(p as B.Identifier).optional;

/** Whether a method can be called as the interface says. */
function takes(params: readonly B.Node[], asked: readonly B.Node[]): boolean {
	return params.every((p, i) => {
		const from = asked[i];
		if (!from) return !isNeeded(p);
		const [a, b] = [typeOf(p), typeOf(from)];
		return !a || !b || a === b;
	});
}

function fits(d: B.TSInterfaceDeclaration, has: ReadonlyMap<string, Has>): boolean {
	return d.body.body.every((m) => {
		const key = keyName(m);
		if (key === null) return false;
		const own = has.get(key);
		if (m.type === 'TSMethodSignature' && (m.kind ?? 'method') === 'method')
			return own ? own !== 'value' && takes(own.params, m.parameters) : !!m.optional;
		if (m.type !== 'TSPropertySignature' && m.type !== 'TSMethodSignature') return false;
		return own ? own === 'value' : !!(m as B.TSPropertySignature).optional;
	});
}

/** The interfaces with methods that something is declared as. */
function asked(project: Project): B.TSInterfaceDeclaration[] {
	const all = project.files.flatMap(({ program }) =>
		find(program, (n): n is B.TSInterfaceDeclaration => n.type === 'TSInterfaceDeclaration'),
	);
	const named = new Set<string>();
	for (const { program } of project.files)
		for (const t of find(program, (n): n is B.TSTypeReference => n.type === 'TSTypeReference'))
			if (t.typeName.type === 'Identifier') named.add(t.typeName.name);
	return all.filter((d) => isActing(d.body) && named.has(d.id.name));
}

function membersOfClass(c: B.ClassDeclaration): Map<string, Has> {
	const has = new Map<string, Has>();
	for (const m of c.body.body) {
		if (m.type === 'ClassMethod' && m.kind === 'constructor') {
			for (const p of m.params) {
				if (p.type !== 'TSParameterProperty' || /^pr/.test(p.accessibility ?? '')) continue;
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				if (own.type === 'Identifier') has.set(own.name, 'value');
			}
			continue;
		}
		if (m.type !== 'ClassMethod' && m.type !== 'ClassProperty') continue;
		const key = keyName(m);
		if (key === null || m.static || /^pr/.test(m.accessibility ?? '')) continue;
		has.set(key, m.type === 'ClassMethod' && m.kind === 'method' ? m : 'value');
	}
	return has;
}

function membersOfInterface(d: B.TSInterfaceDeclaration): Map<string, Has> {
	const has = new Map<string, Has>();
	for (const m of d.body.body) {
		const key = keyName(m);
		if (key === null || (m as B.TSPropertySignature).optional) continue;
		const isMethod = m.type === 'TSMethodSignature' && (m.kind ?? 'method') === 'method';
		has.set(key, isMethod ? { params: m.parameters } : 'value');
	}
	return has;
}

const namedBy = (c: B.ClassDeclaration): Set<string> =>
	new Set(
		(c.implements ?? []).flatMap((i) =>
			i.type === 'TSExpressionWithTypeArguments' && i.expression.type === 'Identifier'
				? [i.expression.name]
				: [],
		),
	);

/**
 * Tells of each class which interfaces it fits without naming them. One with the same members
 * implements the interface; where objects have more, the variables of the interface are `As Object`.
 */
export function fittingClasses(project: Project, classes: readonly ClassPlace[]): void {
	const all = asked(project);
	if (!all.length) return;
	const exact: { readonly node: B.ClassDeclaration; readonly d: B.TSInterfaceDeclaration }[] = [];
	const wide = wideInterfaces(project.files.map((f) => f.program));
	for (const { node } of classes) {
		const named = namedBy(node);
		// (What takes a literal knows it as the interface it was made for, and passes it on as that.)
		const isLiteral = named.size > 0 && 'ofLiteral' in node.body;
		const own = isLiteral ? all.find((d) => named.has(d.id.name)) : undefined;
		const has = own ? membersOfInterface(own) : membersOfClass(node);
		for (const d of all) {
			if (named.has(d.id.name) || !fits(d, has)) continue;
			const keys = d.body.body.map(keyName);
			if (has.size === keys.length && keys.every((k) => has.has(k ?? ''))) exact.push({ node, d });
			else markWide(d);
		}
	}
	for (const { node, d } of exact) {
		if (isMarkedWide(d) || wide.has(d.id.name.toLowerCase())) {
			markWide(d);
			continue;
		}
		const said = { type: 'TSExpressionWithTypeArguments', expression: id(d.id.name) };
		node.implements = [...(node.implements ?? []), said as B.TSExpressionWithTypeArguments];
	}
}

/** The one interface that a literal without a type of its own fits. */
export function fittingType(project: Project, o: B.ObjectExpression): B.TSType | null {
	const has = new Map<string, Has>();
	for (const p of o.properties) {
		const key = p.type === 'SpreadElement' || p.computed ? null : keyName(p);
		if (key === null) return null;
		if (p.type === 'ObjectMethod') has.set(key, p.kind === 'method' ? p : 'value');
		else if (p.type === 'ObjectProperty') has.set(key, isFunction(p.value) ? p.value : 'value');
	}
	if (![...has.values()].some((h) => h !== 'value')) return null;
	const found = asked(project).filter((d) => fits(d, has));
	const [only] = found;
	return only && found.length === 1
		? ({ type: 'TSTypeReference', typeName: id(only.id.name) } as B.TSTypeReference)
		: null;
}
