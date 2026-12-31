// `add(...PAIR)`, `n.toLocaleString(LOCALE, MONEY)`, `EURO.format(n)` or `new Proxy(target, handler)` with
// a constant of another file. VBA needs to know there what the constant holds, so that is written in its
// place; within one file the passes that need it look it up themselves.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { fileNamesOf } from './globals';
import { fileOf } from './own-type-names';
import { copyOf, find, isFunction, rewrite } from './rewrite';

const FORMATS = /^toLocale(?:Date|Time)?String$/;
/** What is read of an array or object that stays as it is. */
const READS = /^(?:length|map|filter|join|includes|indexOf|some|every|slice|forEach|find|format)$/;

type Named = B.MemberExpression & { property: B.Identifier };
const isNamed = (n: B.Node): n is Named =>
	n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier';

const isIntl = (n: B.Node | null | undefined): boolean =>
	n?.type === 'NewExpression' &&
	n.callee.type === 'MemberExpression' &&
	n.callee.object.type === 'Identifier' &&
	n.callee.object.name === 'Intl';

const uncast = (n: B.Node): B.Node =>
	/^TS(?:As|Satisfies|NonNull)Expression$/.test(n.type)
		? uncast((n as B.TSAsExpression).expression)
		: n;

/** Whether a value is written out: texts, numbers, and arrays and objects of them. */
function isData(n: B.Node | null | undefined): boolean {
	const e = n && uncast(n);
	switch (e?.type) {
		case 'StringLiteral':
		case 'NumericLiteral':
		case 'BooleanLiteral':
		case 'NullLiteral':
			return true;
		case 'UnaryExpression':
			return e.operator === '-' && isData(e.argument);
		case 'ArrayExpression':
			return e.elements.every(isData);
		case 'ObjectExpression':
			return e.properties.every(
				(p) => p.type === 'ObjectProperty' && !p.computed && isData(p.value),
			);
		case 'NewExpression':
			return isIntl(e) && e.arguments.every(isData);
		default:
			return false;
	}
}

export function importedConstants(project: Project): void {
	const taken = new Set<B.VariableDeclarator>();
	for (const file of project.files) {
		const constants = new Constants(project, file, taken);
		if (constants.known.size) constants.put();
	}
	for (const file of project.files) dropFormatters(project, file, taken);
}

class Constants {
	/** The declarations of the constants a file imports, by the name they have in it. */
	readonly known = new Map<string, { declarator: B.VariableDeclarator; home: HandFile }>();

	constructor(
		private readonly project: Project,
		private readonly file: HandFile,
		private readonly taken: Set<B.VariableDeclarator>,
	) {
		for (const s of file.program.body) {
			const home = s.type === 'ImportDeclaration' && fileOf(project.files, s.source.value);
			if (!home) continue;
			for (const x of (s as B.ImportDeclaration).specifiers) {
				if (x.type !== 'ImportSpecifier' || x.imported.type !== 'Identifier') continue;
				const declarator = constantOf(home, x.imported.name);
				if (declarator) this.known.set(x.local.name, { declarator, home });
			}
		}
		for (const f of find(file.program, (n): n is B.Node => 'params' in n || isDeclarator(n)))
			for (const name of namesOf(f)) this.known.delete(name);
	}

	put(): void {
		rewrite(this.file.program, (n) => {
			if (n.type === 'SpreadElement') n.argument = this.data(n.argument) as B.Expression;
			if (n.type !== 'CallExpression' && n.type !== 'NewExpression') return;
			const { callee, arguments: args } = n;
			if (callee.type === 'Identifier' && callee.name === 'Proxy' && args[1])
				args[1] = this.handler(args[1]) as B.Expression;
			if (!isNamed(callee)) return;
			if (callee.object.type === 'Identifier' && isIntl(this.init(callee.object.name)))
				callee.object = this.data(callee.object) as B.Expression;
			if (isIntl(n) || FORMATS.test(callee.property.name))
				n.arguments = args.map((a) => this.data(a) as B.Expression);
		});
	}

	private init(name: string): B.Node | null {
		return this.known.get(name)?.declarator.init ?? null;
	}

	/** What an expression holds, with constants of data written out; itself when that is not known. */
	private data(e: B.Node): B.Node {
		if (e.type === 'ObjectExpression') {
			for (const p of e.properties)
				if (p.type === 'ObjectProperty') p.value = this.data(p.value) as B.Expression;
			return e;
		}
		const init = e.type === 'Identifier' ? this.init(e.name) : null;
		if (e.type !== 'Identifier' || !isData(init) || this.isChanged(e.name)) return e;
		return this.take(e.name);
	}

	/** The traps of a Proxy, where they use nothing else of their own file. */
	private handler(e: B.Node): B.Node {
		const init = e.type === 'Identifier' ? this.init(e.name) : null;
		if (e.type !== 'Identifier' || init?.type !== 'ObjectExpression') return e;
		const { home } = this.known.get(e.name) as { home: HandFile };
		const own = fileNamesOf(home);
		const uses = find(init, (n): n is B.Identifier => n.type === 'Identifier');
		return uses.some((n) => own.has(n.name)) ? e : this.take(e.name);
	}

	private take(name: string): B.Node {
		const { declarator } = this.known.get(name) as { declarator: B.VariableDeclarator };
		this.taken.add(declarator);
		return copyOf(uncast(declarator.init as B.Node));
	}

	/** Whether some code may change the array or object, or hand it on to code that does. */
	private isChanged(name: string): boolean {
		const { init } = (this.known.get(name) as { declarator: B.VariableDeclarator }).declarator;
		if (init?.type === 'TSAsExpression' && isConst(init.typeAnnotation)) return false;
		if (!/^(?:Array|Object)Expression$/.test(uncast(init as B.Node).type)) return false;
		return this.project.files.some(({ program }) => {
			let changed = false;
			rewrite(program, (n, parent, key) => {
				if (n.type !== 'Identifier' || n.name !== name || !parent) return;
				if (/^(?:id|key|imported|local|exported|property)$/.test(key)) return;
				if (parent.type === 'SpreadElement' || isLiteralUse(parent, key)) return;
				const isRead = isNamed(parent) && READS.test(parent.property.name);
				if (!isRead) changed = true;
			});
			return changed;
		});
	}
}

/** `n.toLocaleString(LOCALE, MONEY)`: a method of the library, which changes nothing. */
const isLiteralUse = (parent: B.Node, key: string): boolean =>
	key === 'arguments' &&
	(isIntl(parent) ||
		(parent.type === 'CallExpression' &&
			isNamed(parent.callee) &&
			FORMATS.test(parent.callee.property.name)));

const isConst = (t: B.TSType): boolean =>
	t.type === 'TSTypeReference' && t.typeName.type === 'Identifier' && t.typeName.name === 'const';

const isDeclarator = (n: B.Node): boolean => n.type === 'VariableDeclarator';

/** The names a function's parameters or a variable's declaration give. */
function namesOf(n: B.Node): string[] {
	const parts = isFunction(n) ? n.params : isDeclarator(n) ? [(n as B.VariableDeclarator).id] : [];
	return parts.flatMap((p) =>
		find(p, (x): x is B.Identifier => x.type === 'Identifier').map((x) => x.name),
	);
}

function constantOf({ program }: HandFile, name: string): B.VariableDeclarator | null {
	for (const s of program.body) {
		const d = declared(s);
		if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue;
		for (const v of d.declarations)
			if (v.id.type === 'Identifier' && v.id.name === name && v.init) return v;
	}
	return null;
}

/** A formatter whose uses are all written out is nothing the program needs. */
function dropFormatters(
	project: Project,
	file: HandFile,
	taken: ReadonlySet<B.VariableDeclarator>,
): void {
	const isDropped = (v: B.VariableDeclarator): boolean => {
		if (!taken.has(v) || !isIntl(v.init)) return false;
		const { name } = v.id as B.Identifier;
		let uses = 0;
		for (const { program } of project.files)
			rewrite(program, (n, parent) => {
				if (n.type === 'Identifier' && n.name === name && !/^Import/.test(parent?.type ?? ''))
					uses++;
			});
		return uses === 1;
	};
	const { program } = file;
	program.body = program.body.filter((s) => {
		const d = declared(s);
		if (d.type !== 'VariableDeclaration') return true;
		const gone = d.declarations.filter(isDropped).map((v) => (v.id as B.Identifier).name);
		if (!gone.length) return true;
		d.declarations = d.declarations.filter((v) => !gone.includes((v.id as B.Identifier).name));
		for (const other of project.files) unimport(other.program, gone);
		return d.declarations.length > 0;
	});
}

function unimport(program: B.Program, names: readonly string[]): void {
	for (const s of program.body)
		if (s.type === 'ImportDeclaration')
			s.specifiers = s.specifiers.filter(
				(x) =>
					x.type !== 'ImportSpecifier' ||
					x.imported.type !== 'Identifier' ||
					!names.includes(x.imported.name),
			);
}
