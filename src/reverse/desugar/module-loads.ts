// Modules of the program loaded with `require('./x')` or `import('./x')`: all modules of a VBA project
// are there from the start, so the call becomes the module's name, imported at the top of the file.
import type * as B from '@babel/types';
import { moduleName, type HandFile, type Project } from './files';
import { call, find, id, isFunction, member, rewrite } from './rewrite';

/** Modules of the program loaded where they are used. */
export class Loaded {
	/** The name each module is imported as. */
	private readonly spaces = new Map<string, string>();
	private readonly modules: ReadonlySet<string>;

	constructor(
		private readonly project: Project,
		private readonly file: HandFile,
		private readonly own: ReadonlySet<string>,
	) {
		this.modules = new Set(project.files.map((f) => moduleName(f.fileName)));
	}

	replace(): void {
		const { program } = this.file;
		this.callbacks();
		// `const m = require('./x')`: the module under its own name.
		const known = new Map<string, B.Expression>();
		rewrite(program, (n) => {
			if (n.type !== 'VariableDeclaration' || n.kind !== 'const') return;
			const left = n.declarations.filter((d) => !this.named(d, known));
			if (left.length === n.declarations.length) return;
			if (left.length) return { ...n, declarations: left };
			return { type: 'EmptyStatement' } as B.EmptyStatement;
		});
		rewrite(program, (n, parent, key) => {
			if (n.type === 'ObjectProperty' && n.shorthand && n.value.type === 'Identifier')
				n.shorthand = !known.has(n.value.name);
			if (n.type === 'Identifier') {
				const { computed } = (parent ?? {}) as { computed?: boolean };
				if ((key === 'property' || key === 'key') && !computed) return;
				const space = known.get(n.name);
				return space && { ...space };
			}
			const module = this.moduleOf(n);
			return module === null ? undefined : this.space(module);
		});
		for (const [module, name] of this.spaces)
			program.body.unshift({
				type: 'ImportDeclaration',
				source: { type: 'StringLiteral', value: `./${module}` },
				specifiers: [{ type: 'ImportNamespaceSpecifier', local: id(name) }],
			} as unknown as B.ImportDeclaration);
	}

	/** `import('./x').then((m) => ...)`: the callback with the module in place of its parameter. */
	private callbacks(): void {
		rewrite(this.file.program, (n) => {
			if (n.type !== 'CallExpression' || n.callee.type !== 'MemberExpression') return;
			const module = this.moduleOf(n.callee.object);
			const [f] = n.arguments;
			if (module === null || (n.callee.property as B.Identifier).name !== 'then') return;
			if (!f || !isFunction(f) || f.params.length !== 1) return;
			const [param] = f.params as B.Node[];
			const declaration = {
				type: 'VariableDeclaration',
				kind: 'const',
				declarations: [{ type: 'VariableDeclarator', id: param, init: n.callee.object }],
			} as B.VariableDeclaration;
			const { body } = f as B.ArrowFunctionExpression;
			const statements =
				body.type === 'BlockStatement'
					? body.body
					: [{ type: 'ReturnStatement', argument: body } as B.ReturnStatement];
			f.params = [];
			f.body = {
				type: 'BlockStatement',
				body: [declaration, ...statements],
				directives: [],
			} as unknown as B.BlockStatement;
			n.callee.object = call(member(id('Promise'), 'resolve'));
		});
	}

	/** The module of the program that an expression loads, or null. */
	private moduleOf(e: B.Node | null | undefined): string | null {
		if (e?.type === 'AwaitExpression') {
			const { argument } = e;
			return this.isImport(argument) ? this.moduleOf(argument) : null;
		}
		let source: B.Node | undefined;
		if (e?.type === 'ImportExpression') source = e.source;
		else if (e?.type === 'CallExpression' && e.arguments.length === 1) {
			const { callee } = e;
			if (
				callee.type === 'Import' ||
				(callee.type === 'Identifier' && callee.name === 'require' && !this.own.has('require'))
			)
				source = e.arguments[0];
		}
		if (source?.type !== 'StringLiteral' || !source.value.startsWith('.')) return null;
		const name = moduleName(source.value.replace(/\.[cm]?[jt]s$/, ''));
		return this.modules.has(name) ? name : null;
	}

	private isImport = (e: B.Node): boolean =>
		e.type === 'ImportExpression' || (e.type === 'CallExpression' && e.callee.type === 'Import');

	private space(module: string): B.Identifier {
		let name = this.spaces.get(module);
		if (name === undefined) {
			name = this.project.names.fresh(`${module}Module`);
			this.spaces.set(module, name);
			this.project.note(
				this.file,
				this.file.program,
				`${module} is not loaded when it is asked for: all modules of a VBA project are loaded together`,
			);
		}
		return id(name);
	}

	/** Whether a declarator only names a module or its exports; `known` gets what stands for them. */
	private named(d: B.VariableDeclarator, known: Map<string, B.Expression>): boolean {
		const module = this.moduleOf(d.init);
		if (module === null || !d.init) return false;
		if (d.id.type === 'Identifier') {
			if (!this.once(d.id.name)) return false;
			known.set(d.id.name, this.space(module));
			return true;
		}
		if (d.id.type !== 'ObjectPattern') return false;
		const pairs: [string, string][] = [];
		for (const p of d.id.properties) {
			if (p.type !== 'ObjectProperty' || p.computed) return false;
			if (p.key.type !== 'Identifier' || p.value.type !== 'Identifier') return false;
			if (!this.once(p.value.name)) return false;
			pairs.push([p.value.name, p.key.name]);
		}
		for (const [local, name] of pairs) known.set(local, member(this.space(module), name));
		return true;
	}

	/** Whether a file declares a name once, so that every use of it is that declaration's. */
	private once(name: string): boolean {
		const declarations = [
			...find(this.file.program, isFunction).flatMap((f) => [
				...f.params.flatMap((p) => find(p, (n): n is B.Identifier => n.type === 'Identifier')),
				...(f.type === 'FunctionDeclaration' && f.id ? [f.id] : []),
			]),
			...find(
				this.file.program,
				(n): n is B.VariableDeclarator => n.type === 'VariableDeclarator',
			).flatMap((v) => find(v.id, (n): n is B.Identifier => n.type === 'Identifier')),
		].filter((i) => i.name === name);
		// `{ f }` in a pattern names it twice, as the key and as the variable.
		return declarations.length <= 1 || (declarations.length === 2 && this.isPattern(name));
	}

	private isPattern(name: string): boolean {
		return (
			find(
				this.file.program,
				(n): n is B.ObjectProperty =>
					n.type === 'ObjectProperty' &&
					n.shorthand &&
					n.value.type === 'Identifier' &&
					n.value.name === name &&
					n.key.type === 'Identifier',
			).length === 1
		);
	}
}
