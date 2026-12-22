// The `newX()` factory the translator writes for a user-defined type.
import type * as B from '@babel/types';
import { declarationOf } from './file-header';

/** What the `newX()` factory of record `X` says of its fields. */
export interface RecordFactory {
	/** The initial values, which hold the bounds of array fields. */
	readonly initial: B.ObjectExpression;
	/** The fields declared As New. */
	readonly created: ReadonlySet<string>;
}

const keyName = (p: B.ObjectExpression['properties'][number]): string =>
	p.type === 'ObjectProperty' && p.key.type === 'Identifier' ? p.key.name : '';

/** The `newX()` factory of record `X`. */
export function recordFactory(body: readonly B.Statement[], name: string): RecordFactory | null {
	for (const s of body) {
		const f = declarationOf(s);
		if (f.type !== 'FunctionDeclaration' || f.id?.name !== `new${name}`) continue;
		const r = f.body.body.find((x): x is B.ReturnStatement => x.type === 'ReturnStatement');
		let made: B.Node | null | undefined = r?.argument;
		// `countedRecord({ ... }, 'c')`: the names are of the fields that can hold objects.
		if (made?.type === 'CallExpression' && made.arguments[1]?.type === 'StringLiteral')
			made = made.arguments[0];
		if (made?.type === 'ObjectExpression') return { initial: made, created: new Set() };
		if (made?.type !== 'CallExpression') continue;
		// `autoFields({ ... }, { c: () => new Collection() })`
		const [initial, create] = made.arguments;
		if (initial?.type === 'ObjectExpression' && create?.type === 'ObjectExpression')
			return { initial, created: new Set(create.properties.map(keyName)) };
	}
	return null;
}
