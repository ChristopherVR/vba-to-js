// Public variables of an interface that the translator wrote as properties, as a class that
// implements the interface needed them so (`src/front/interface-fields.ts`). They come back as the
// variables they were.
import type * as B from '@babel/types';
import { PUBLIC_FIELDS } from '../bridge/names';

const DECLARATION = /^Public[ \t]+\w+[%&!#@$^]?(?:[ \t]+As[ \t]+\w+(?:\.\w+)?)?$/i;

export interface PublicFields {
	/** The declarations, as the module had them, that follow the field `name` (or start the class). */
	readonly after: (name: string) => readonly string[];
	/** The members that stand for them. */
	readonly hidden: ReadonlySet<B.Node>;
}

const NONE: PublicFields = { after: () => [], hidden: new Set() };

/** The metadata of a class that lists such variables: `name:private name:field before it:declaration` lines. */
export const isPublicFields = (m: B.Node): boolean =>
	m.type === 'ClassProperty' &&
	!!m.static &&
	!!m.readonly &&
	m.key.type === 'StringLiteral' &&
	m.key.value === PUBLIC_FIELDS &&
	m.value?.type === 'StringLiteral';

export function publicFields(d: B.ClassDeclaration): PublicFields {
	const listed = d.body.body.find(isPublicFields) as B.ClassProperty | undefined;
	if (!listed) return NONE;
	const names = new Set<string>();
	const entries: { name: string; before: string; line: string }[] = [];
	for (const entry of (listed.value as B.StringLiteral).value.split('\n')) {
		const [name = '', held = '', before = '', line = ''] = entry.split(':');
		if (!name || !DECLARATION.test(line)) continue;
		entries.push({ name, before, line });
		names.add(name);
		if (held) names.add(held);
	}
	const hidden = new Set<B.Node>([listed]);
	for (const m of d.body.body) {
		if (m.type !== 'ClassMethod' && m.type !== 'ClassProperty') continue;
		if (m.static || m.key.type !== 'Identifier') continue;
		// `Size`, `get_Size`, and `Shape$Size` where a class has a `Size` of its own.
		const name = m.key.name.replace(/^(?:get|let|set)_/, '').replace(/^\w+\$/, '');
		if (names.has(name)) hidden.add(m);
	}
	const after = (name: string): string[] => {
		const out: string[] = [];
		const reached = new Set([name]);
		for (const { name: own, before, line } of entries) {
			if (!reached.has(before)) continue;
			out.push(line);
			reached.add(own);
		}
		return out;
	};
	return { after, hidden };
}
