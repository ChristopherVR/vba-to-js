// The `newX()` factory the translator writes for a user-defined type: `newX2()` in a module with a
// `Function NewX` of its own, so its shape tells it from a function of the program.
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

/** What a factory's body makes, or null for another function. */
function madeBy(f: B.FunctionDeclaration): RecordFactory | null {
	const r = f.body.body.find((x): x is B.ReturnStatement => x.type === 'ReturnStatement');
	let made: B.Node | null | undefined = r?.argument;
	// `countedRecord({ ... }, 'c')`: the names are of the fields that can hold objects.
	if (made?.type === 'CallExpression' && made.arguments[1]?.type === 'StringLiteral')
		made = made.arguments[0];
	if (made?.type === 'ObjectExpression') return { initial: made, created: new Set() };
	if (made?.type !== 'CallExpression') return null;
	// `autoFields({ ... }, { c: () => new Collection() })`
	const [initial, create] = made.arguments;
	return initial?.type === 'ObjectExpression' && create?.type === 'ObjectExpression'
		? { initial, created: new Set(create.properties.map(keyName)) }
		: null;
}

/** The record a function is the factory of (`function newPoint2(): Point`), if it is one. */
export function factoryRecord(f: B.Node): string | null {
	if (f.type !== 'FunctionDeclaration' || !f.id || f.params.length) return null;
	const t = f.returnType?.type === 'TSTypeAnnotation' ? f.returnType.typeAnnotation : null;
	if (t?.type !== 'TSTypeReference' || t.typeName.type !== 'Identifier') return null;
	const { name } = t.typeName;
	const ends = f.id.name.startsWith(`new${name}`) && f.id.name.slice(name.length + 3);
	return ends !== false && /^\d*$/.test(ends) && madeBy(f) ? name : null;
}

/** The factory of record `X`. */
export function recordFactory(body: readonly B.Statement[], name: string): RecordFactory | null {
	for (const s of body) {
		const f = declarationOf(s);
		if (f.type === 'FunctionDeclaration' && factoryRecord(f) === name) return madeBy(f);
	}
	return null;
}
