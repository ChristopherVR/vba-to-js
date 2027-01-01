// What has no meaningful VBA rendering. Each refusal is a `subset` error that says why and what
// to write instead, and the output keeps a placeholder (an expression) or a `' (not converted)`
// comment (a statement), so the module is still written and the gap is visible.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { refusedModule } from '../node-modules/refusal';
import { atom, type Out } from '../syntax';

/** Why an expression of each kind has no VBA form, and what to write instead. */
const EXPRESSIONS: Readonly<Record<string, string>> = {
	YieldExpression:
		'yield has no VBA form (VBA cannot suspend a procedure) in a generator that cannot be written as a class: declare the generator as a function or a method, or return an array of the values',
	TaggedTemplateExpression:
		'A tagged template has no VBA form when its tag is no plain name or reads strings.raw: call the tag function with the strings and the values',
	Import:
		"A dynamic import has a VBA form for a module of the program named by a constant path ('./x'): all modules of a VBA project are loaded together, so call the module directly",
	ImportExpression:
		"A dynamic import has a VBA form for a module of the program named by a constant path ('./x'): all modules of a VBA project are loaded together, so call the module directly",
	MetaProperty: 'import.meta has no VBA form: pass what you need as an argument',
	ClassExpression:
		'A class expression inside other code has no VBA form: declare the class at the top level (it becomes a class module)',
	Super:
		'super has no VBA form where the base is no class of the program: keep an object of the base class in a field',
	DoExpression: 'A do expression has no VBA form: move its statements before this one',
	RecordExpression: 'A record literal has no VBA form: use an object literal (a Dictionary)',
	TupleExpression: 'A tuple literal has no VBA form: use an array literal',
	PrivateName: 'A #private name has no VBA form: use a Private field of the class',
};

/** Reports an expression with no VBA form and writes a placeholder. */
export function refuseExpression(x: ExpressionWriter, e: B.Node): Out {
	const message =
		EXPRESSIONS[e.type] ??
		`A ${e.type} has no VBA form: rewrite it with the constructs listed in docs/translation.md`;
	x.ctx.unsupported(e, message);
	return atom(`[${e.type}]`);
}

/** Why a statement of each kind has no VBA form. */
const STATEMENTS: Readonly<Record<string, string>> = {
	ClassDeclaration:
		'A class that uses variables of the function around it has no VBA form: give it what it needs through its constructor',
	WithStatement: "JavaScript's with has no VBA form: name the object's members in full",
	ImportDeclaration: 'An import inside a function has no VBA form',
	ExportNamedDeclaration: 'An export inside a function has no VBA form',
};

/** Reports a statement with no VBA form (or writes a statement substitute for it). */
export function refuseStatement(x: ExpressionWriter, s: B.Statement): void {
	const st = x.st;
	st.lead(s);
	if (s.type === 'DebuggerStatement') {
		x.ctx.substitute(s, 'debugger is Stop, which breaks into the VBA debugger');
		st.line(s, 'Stop');
		return;
	}
	if (
		s.type === 'TSTypeAliasDeclaration' ||
		s.type === 'TSInterfaceDeclaration' ||
		s.type === 'TSDeclareFunction' ||
		s.type === 'TSModuleDeclaration'
	) {
		x.ctx.substitute(
			s,
			'A type declared inside a function is dropped: VBA has no local types, and the variables using it are typed by what it stands for',
		);
		x.ctx.comments.reached(s.loc?.end.line ?? 0);
		return;
	}
	if (s.type === 'TSEnumDeclaration') {
		x.ctx.unsupported(
			s,
			'An enum declared inside a function has no VBA form: declare it at the top level',
		);
		x.ctx.comments.reached(s.loc?.end.line ?? 0);
		return;
	}
	const message =
		STATEMENTS[s.type] ??
		`A ${s.type} has no VBA form: rewrite it with the constructs listed in docs/translation.md`;
	x.ctx.unsupported(s, message);
	st.w.line(`' (not converted: ${s.type})`);
	x.ctx.comments.reached(s.loc?.end.line ?? 0);
}

/** Global names whose use has no VBA form, with why. */
export const REFUSED_GLOBALS: Readonly<Record<string, string>> = {
	eval: 'eval has a VBA form for a constant text that is TypeScript; text made at run time has none (VBA cannot run it): write the code itself, or Application.Run a procedure by name',
	Function:
		'new Function has a VBA form for constant texts that use only their parameters and globals; text made at run time has none (VBA cannot run it): write the function itself',
	Symbol:
		'This use of Symbol has no VBA form: Symbol(), Symbol.for and Symbol.keyFor have one; a well-known symbol needs a method with a plain name',
	Proxy:
		'This Proxy has no VBA form (VBA cannot intercept member access): the handler must be an object literal of get, set, has, deleteProperty and ownKeys, or of apply on a function of the module. Otherwise write a class whose Property procedures do the work',
	Reflect:
		'This use of Reflect has no VBA form: get, set, has, deleteProperty, ownKeys, apply (with no other this) and construct (of a class of the program, with an array literal) have one',
	WeakRef: 'This use of WeakRef has no VBA form: VBA objects live while something references them',
	FinalizationRegistry: 'FinalizationRegistry has no VBA form: use Class_Terminate',
	Atomics: 'Atomics has no VBA form: VBA runs one thread',
	SharedArrayBuffer: 'SharedArrayBuffer has no VBA form: VBA runs one thread',
	globalThis:
		'globalThis has a VBA form for a global of the language or a property the program gives it: use the module or host object by name',
	require:
		"require has a VBA form for a module of the program named by a constant path ('./x'): all modules of a VBA project are loaded together",
	Promise:
		'This use of Promise has no VBA form: new Promise, all, allSettled, any, race, resolve and reject have one',
	setTimeout:
		'setTimeout has a VBA form with a function and at most three arguments for it, and a text to run as code has none: give it a function',
	setInterval:
		'setInterval has a VBA form with a function and at most three arguments for it, and a text to run as code has none: give it a function',
	fetch:
		'fetch has a VBA form with an object literal of method, headers and body as its options: what else a request needs has none (use CreateObject("MSXML2.ServerXMLHTTP.6.0"), Windows only)',
	URL: 'URL has no VBA form: take the address apart with split or a pattern, or write a class for it',
	URLSearchParams:
		'URLSearchParams has no VBA form: keep the values in a Map or an object, and use encodeURIComponent for the text',
	TextEncoder: 'TextEncoder has no VBA form: charCodeAt gives the code of a character',
	TextDecoder: 'TextDecoder has no VBA form: String.fromCharCode gives the character of a code',
	AbortController: 'AbortController has no VBA form: VBA waits for what it starts',
	FormData: 'FormData has no VBA form: write the text of the request itself',
	Blob: 'Blob has no VBA form: keep the text or an array of bytes',
	Intl: 'Intl has a VBA form for the format method of a NumberFormat or DateTimeFormat (of a value typed as a number or a Date): use Format with a pattern',
};

/** The reason a use of a global with no VBA form is refused, when `e` is one (and not a name of the program). */
export function refusedGlobal(x: ExpressionWriter, e: B.Node): string | null {
	let root: B.Node = e;
	let asked: B.Node | undefined;
	while (
		root.type === 'MemberExpression' ||
		root.type === 'OptionalMemberExpression' ||
		root.type === 'CallExpression'
	) {
		if (root.type === 'CallExpression') [asked] = root.arguments;
		root = root.type === 'CallExpression' ? root.callee : root.object;
	}
	if (root.type !== 'Identifier' || !Object.hasOwn(REFUSED_GLOBALS, root.name)) return null;
	if (
		x.proc.lookup(root.name) ||
		x.ctx.imported.has(root.name) ||
		x.ctx.info.functions.has(root.name.toLowerCase())
	)
		return null;
	if (root.name === 'require' && asked?.type === 'StringLiteral' && !asked.value.startsWith('.'))
		return refusedModule(asked.value);
	return REFUSED_GLOBALS[root.name] ?? null;
}
