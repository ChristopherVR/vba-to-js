// The interfaces that say less than a class that implements them. An object that VBA was given
// `As Shape` has only the members of Shape from then on, also in a Variant: `s.radius` after
// `s instanceof Circle`, its text and its fields are error 438. A variable of such an interface is
// declared As Object, as that of a class others extend is (`ProgramInfo.isBase`).
import type * as B from '@babel/types';
import { declarationOf } from './file-header';

const lower = (s: string): string => s.toLowerCase();

const keyOf = (m: { key?: B.Node | null; computed?: boolean | null }): string | null => {
	if (m.key?.type === 'PrivateName') return `#${m.key.id.name}`;
	return m.key?.type === 'Identifier' && !m.computed ? lower(m.key.name) : null;
};

/** What a class has for others to read: a private method is called by the class alone. */
function membersOf(d: B.ClassDeclaration): string[] {
	return d.body.body.flatMap((m) => {
		if (m.type === 'ClassMethod' && m.kind === 'constructor')
			return m.params.flatMap((p) => {
				if (p.type !== 'TSParameterProperty') return [];
				const own = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
				return own.type === 'Identifier' ? [lower(own.name)] : [];
			});
		if (m.type !== 'ClassMethod' && m.type !== 'ClassProperty' && m.type !== 'ClassPrivateProperty')
			return [];
		if (m.static || (m.type === 'ClassMethod' && m.accessibility === 'private')) return [];
		return [keyOf(m) ?? ''];
	});
}

type Marked = B.TSInterfaceDeclaration & { takesOthers?: true };

/** An interface that also takes objects of classes that do not name it. */
export const markWide = (d: B.TSInterfaceDeclaration): void => {
	(d as Marked).takesOthers = true;
};

export const isMarkedWide = (d: B.TSInterfaceDeclaration): boolean => !!(d as Marked).takesOthers;

export function wideInterfaces(programs: readonly B.Program[]): ReadonlySet<string> {
	const interfaces = new Map<string, B.TSInterfaceDeclaration>();
	const classes: B.ClassDeclaration[] = [];
	for (const p of programs)
		for (const s of p.body) {
			const d = declarationOf(s);
			if (d.type === 'TSInterfaceDeclaration') interfaces.set(d.id.name, d);
			else if (d.type === 'ClassDeclaration' && d.implements?.length) classes.push(d);
		}
	const wide = new Set<string>();
	for (const [name, d] of interfaces) if (isMarkedWide(d)) wide.add(lower(name));
	for (const d of classes) {
		const own = membersOf(d);
		for (const i of d.implements ?? []) {
			if (i.type !== 'TSExpressionWithTypeArguments' || i.expression.type !== 'Identifier')
				continue;
			const { name } = i.expression;
			const said = interfaces.get(name);
			if (!said) continue;
			const keys = new Set(said.body.body.map((m) => ('key' in m ? keyOf(m) : null)));
			if (own.some((k) => !keys.has(k))) wide.add(lower(name));
		}
	}
	return wide;
}
