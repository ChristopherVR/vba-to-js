// The types a pass gives what it declares: that of the annotation, else what the initial value
// says. They end up in the fields of generated classes, where they tell a Map from an array.
import type * as B from '@babel/types';
import { declared, type Project } from './files';
import { copyOf, id, typed } from './rewrite';

type Annotated = { typeAnnotation?: B.TSTypeAnnotation };

const keyword = (type: string): B.TSType => ({ type }) as unknown as B.TSType;

export const ANY = keyword('TSAnyKeyword');

export const isAny = (t: B.TSType | null | undefined): boolean =>
	!t || t.type === 'TSAnyKeyword' || t.type === 'TSUnknownKeyword';

const LITERALS: Readonly<Record<string, string>> = {
	NumericLiteral: 'TSNumberKeyword',
	StringLiteral: 'TSStringKeyword',
	TemplateLiteral: 'TSStringKeyword',
	BooleanLiteral: 'TSBooleanKeyword',
};

const arrayOf = (elementType: B.TSType): B.TSType =>
	({ type: 'TSArrayType', elementType }) as B.TSType;

export const functionType = (): B.TSType =>
	({
		type: 'TSFunctionType',
		parameters: [],
		typeAnnotation: typed(ANY),
	}) as unknown as B.TSType;

/** The type an annotation names, when there is one. */
export const annotationOf = (n: B.Node | null | undefined): B.TSType | null => {
	const t = (n as { typeAnnotation?: B.Node | null } | null | undefined)?.typeAnnotation;
	return t?.type === 'TSTypeAnnotation' ? t.typeAnnotation : null;
};

/** The type a value has, as far as its own text (and the functions of the project) tell it. */
export function valueType(e: B.Node | null | undefined, project: Project): B.TSType | null {
	if (!e) return null;
	const literal = LITERALS[e.type];
	if (literal) return keyword(literal);
	switch (e.type) {
		case 'ArrayExpression': {
			const items = e.elements.map((i) => valueType(i, project));
			const [first] = items;
			const same = !!first && items.every((i) => i && i.type === first.type && LITERAL.has(i.type));
			return arrayOf(same ? first : ANY);
		}
		case 'ArrowFunctionExpression':
		case 'FunctionExpression':
			return functionType();
		case 'NewExpression':
			return e.callee.type === 'Identifier' && !/Error$/.test(e.callee.name)
				? ({
						type: 'TSTypeReference',
						typeName: id(e.callee.name),
						...(e.typeParameters?.type === 'TSTypeParameterInstantiation' && {
							typeParameters: copyOf(e.typeParameters),
						}),
					} as B.TSTypeReference)
				: null;
		case 'ObjectExpression':
			return e.properties.every((p) => p.type !== 'ObjectMethod')
				? ({ type: 'TSTypeLiteral', members: [] } as unknown as B.TSType)
				: null;
		case 'TSAsExpression':
			return e.typeAnnotation.type === 'TSTypeReference' &&
				e.typeAnnotation.typeName.type === 'Identifier' &&
				e.typeAnnotation.typeName.name === 'const'
				? valueType(e.expression, project)
				: copyOf(e.typeAnnotation);
		case 'TSNonNullExpression':
		case 'ParenthesizedExpression':
			return valueType(e.expression, project);
		case 'MemberExpression': {
			if (e.computed || e.property.type !== 'Identifier') return null;
			if (e.property.name === 'length') return keyword('TSNumberKeyword');
			const of = e.object.type === 'TSAsExpression' ? e.object.typeAnnotation : null;
			const isError =
				of?.type === 'TSTypeReference' &&
				of.typeName.type === 'Identifier' &&
				/Error$/.test(of.typeName.name);
			return isError && e.property.name === 'message' ? keyword('TSStringKeyword') : null;
		}
		case 'BinaryExpression': {
			// A number and a BigInt do not mix, so one number says what the other is.
			const sides = [e.left, e.right].map((x) => valueType(x, project)?.type);
			if (e.operator === '+' && sides.includes('TSStringKeyword'))
				return keyword('TSStringKeyword');
			const number =
				e.operator === '+'
					? sides.every((t) => t === 'TSNumberKeyword')
					: ['-', '*', '/', '%', '**'].includes(e.operator) && sides.includes('TSNumberKeyword');
			return number ? keyword('TSNumberKeyword') : null;
		}
		case 'CallExpression': {
			if (e.callee.type !== 'Identifier') return null;
			const { name } = e.callee;
			const fn = project.functionNamed(name);
			const t = fn?.returnType?.type === 'TSTypeAnnotation' ? fn.returnType.typeAnnotation : null;
			return t && t.type !== 'TSTypePredicate' ? copyOf(t) : null;
		}
		default:
			return null;
	}
}

const LITERAL = new Set(Object.values(LITERALS));

/** `{ typeAnnotation }` for a declaration, or nothing for a type that says nothing. */
export const annotate = (t: B.TSType | null): Annotated =>
	t && !isAny(t) ? { typeAnnotation: typed(copyOf(t)) } : {};

/** Whether a type is an array, which VBA copies where TypeScript shares it. */
export const isArrayType = (t: B.TSType | null): boolean =>
	t?.type === 'TSArrayType' ||
	t?.type === 'TSTupleType' ||
	(t?.type === 'TSTypeOperator' && isArrayType(t.typeAnnotation)) ||
	(t?.type === 'TSTypeReference' &&
		t.typeName.type === 'Identifier' &&
		/^(?:Readonly)?Array$/.test(t.typeName.name));

/** The interface with methods of that name, wherever the project declares it. */
export function interfaceNamed(project: Project, name: string): B.TSInterfaceDeclaration | null {
	for (const { program } of project.files)
		for (const s of program.body) {
			const d = declared(s);
			if (d.type === 'TSInterfaceDeclaration' && d.id.name === name) return d;
		}
	return null;
}
