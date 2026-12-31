// The types TypeScript's library declares. In a hand-written file `RegExp` is TypeScript's, though a VBA
// project can have a class of that name, so the pass gives such a name a spelling that no class can
// have (`types.ts`). A type that VBA has nothing like (`ProxyHandler`, `Intl.NumberFormatOptions`) is any
// value: as it is written it would name a class that is nowhere. It also drops the `!` of
// `o.list![0]`, which says something of a type only.
import type * as B from '@babel/types';
import { ANY } from './annotations';
import { declared, type HandFile, type Project } from './files';
import { copyOf, id, rewrite } from './rewrite';
import { keyword } from './support-call';

const words = (text: string): readonly string[] => text.split(' ');

const LIBRARY: Readonly<Record<string, string>> = {
	RegExp: ' RegExp',
	RegExpMatchArray: ' RegExpMatch',
	RegExpExecArray: ' RegExpMatch',
};

/** Types that are another one in all but name. */
const SAME = new Map<string, 'String' | 'Number' | 'Boolean'>([
	...words('String Uppercase Lowercase Capitalize Uncapitalize').map((n) => [n, 'String'] as const),
	['Number', 'Number'],
	['Boolean', 'Boolean'],
]);

/** Lists: of what they are given, or of numbers. */
const LISTS = /^(?:ArrayLike|ConcatArray|(?:Int|Uint|Float)(?:8|16|32|64)(?:Clamped)?Array)$/;

/** Types of the library, of Node and of browsers for which a variable can hold any value. */
const OTHERS: ReadonlySet<string> = new Set(
	words(
		'ProxyHandler PropertyDescriptor PropertyDescriptorMap TypedPropertyDescriptor PropertyKey ' +
			'PromiseLike PromiseSettledResult PromiseFulfilledResult ' +
			'PromiseRejectedResult PromiseConstructor ThisType ThisParameterType OmitThisParameter ' +
			'ReturnType InstanceType Parameters ConstructorParameters Exclude Extract NoInfer ' +
			'ErrorOptions ' +
			'Console JSON Math Reflect Atomics BigInt ArrayBuffer ArrayBufferLike ArrayBufferView ' +
			'SharedArrayBuffer DataView BigInt64Array BigUint64Array ' +
			'FinalizationRegistry Disposable AsyncDisposable ' +
			'Buffer BufferEncoding URL URLSearchParams Response Request RequestInit ResponseInit Headers ' +
			'HeadersInit BodyInit Blob File FormData AbortSignal AbortController TextEncoder TextDecoder ' +
			'Event EventTarget EventListener CustomEvent MessageEvent Element HTMLElement Document Window ' +
			'Node Storage WebSocket ReadableStream WritableStream',
	),
);

/** Library types that are in a namespace: `Intl.NumberFormat`, `NodeJS.Timeout`. */
const SPACES: ReadonlySet<string> = new Set(['Intl', 'NodeJS']);

/** The names a file has types of its own for: what the program declares, and what the file imports. */
function namesOf(project: Project, file: HandFile): Set<string> {
	const out = new Set<string>();
	for (const { program } of project.files)
		for (const s of program.body) {
			const d = declared(s);
			if (/^(?:Class|TSInterface|TSTypeAlias|TSEnum|TSModule)Declaration$/.test(d.type)) {
				const { id: name } = d as B.TSTypeAliasDeclaration;
				if (name?.type === 'Identifier') out.add(name.name);
			}
		}
	for (const s of file.program.body)
		if (s.type === 'ImportDeclaration') for (const x of s.specifiers) out.add(x.local.name);
	return out;
}

export function libraryTypes(project: Project): void {
	for (const file of project.files) {
		const own = namesOf(project, file);
		rewrite(file.program, (n) => {
			if (n.type === 'TSNonNullExpression') {
				let inner: B.Expression = n.expression;
				while (inner.type === 'TSNonNullExpression') inner = inner.expression;
				return inner;
			}
			if (n.type === 'TSBigIntKeyword') return reference(' bigint');
			// An array is an object too, and no Object of VBA.
			if (n.type === 'TSObjectKeyword') return copyOf(ANY);
			return n.type === 'TSTypeReference' ? typeOf(project, n, own) : undefined;
		});
	}
}

function typeOf(
	project: Project,
	t: B.TSTypeReference,
	own: ReadonlySet<string>,
): B.TSType | undefined {
	const { typeName } = t;
	if (typeName.type === 'TSQualifiedName') {
		const { left } = typeName;
		const isLibrary = left.type === 'Identifier' && SPACES.has(left.name) && !own.has(left.name);
		return isLibrary ? copyOf(ANY) : undefined;
	}
	if (typeName.type !== 'Identifier' || own.has(typeName.name)) return undefined;
	const { name } = typeName;
	const spelled = LIBRARY[name];
	if (spelled) return reference(spelled);
	const same = SAME.get(name);
	if (same) return keyword(same);
	const [of] = t.typeParameters?.params ?? [];
	if (LISTS.test(name))
		return { type: 'TSArrayType', elementType: of ?? keyword('Number') } as B.TSArrayType;
	if (!OTHERS.has(name)) return undefined;
	const value =
		of?.type === 'TSTypeQuery' && of.exprName.type === 'Identifier' ? of.exprName.name : null;
	if (value !== null && name === 'InstanceType' && own.has(value)) return reference(value);
	if (value !== null && name === 'ReturnType') {
		const gives = project.functionNamed(value)?.returnType;
		if (gives?.type === 'TSTypeAnnotation') return copyOf(gives.typeAnnotation);
	}
	return copyOf(ANY);
}

const reference = (name: string): B.TSTypeReference =>
	({ type: 'TSTypeReference', typeName: id(name) }) as B.TSTypeReference;
