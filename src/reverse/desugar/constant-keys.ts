// Members named by an expression: `static [PREFIX + 'Count'] = 0`, `['do-it']() {}`, `[Keys.Open]`,
// `[tag]` with `const tag = Symbol()`. VBA fixes the names of a class when it is written, so a key
// whose value the program says is worked out here and the member gets that name (or, where VBA has
// no such name, one made from it). `o['do-it']` reads the same member. Any other key is refused
// where the class is written.
import type * as B from '@babel/types';
import { declared, type HandFile, type Project } from './files';
import { find, id, isFunction, rewrite, type Made } from './rewrite';

type Value = string | number;

const PLAIN = /^[A-Za-z_$][\w$]*$/;

type Keyed = B.Node & { key: B.Node; computed?: boolean };

const isMember = (n: B.Node): n is B.ClassBody['body'][number] & Keyed =>
	/^Class(?:Accessor)?(?:Property|Method)$|^TSDeclareMethod$|^TSAbstract/.test(n.type) &&
	'key' in n;

const names = (n: B.Node | null | undefined): string[] =>
	find(n, (i): i is B.Identifier => i.type === 'Identifier').map((i) => i.name);

export class ConstantKeys {
	/** A key no VBA name is, to the name its member has. */
	private readonly given = new Map<string, string>();
	/** `const tag = Symbol()`: the variable, to the name of the members it names. */
	private readonly symbols = new Map<string, string>();

	constructor(private readonly project: Project) {}

	/** Gives the members that a symbol names their names, before the fields of classes are declared. */
	nameSymbols(): void {
		this.findSymbols();
		if (!this.symbols.size) return;
		for (const { program } of this.project.files)
			rewrite(program, (n) => {
				if (!('computed' in n) || !n.computed) return;
				const at = 'property' in n ? 'property' : 'key';
				const key = (n as unknown as Record<string, B.Node | undefined>)[at];
				const own = key?.type === 'Identifier' ? this.symbols.get(key.name) : undefined;
				if (own)
					Object.assign(n, { computed: false, [at]: Object.assign(id(own), { loc: key?.loc }) });
			});
	}

	apply(): void {
		const members = new Set<string>();
		for (const file of this.project.files)
			rewrite(file.program, (n) => {
				if (isMember(n)) this.name(file, n, members);
				else if (
					n.type === 'ObjectExpression' &&
					n.properties.some((p) => p.type === 'ObjectMethod')
				)
					for (const p of n.properties) if (p.type !== 'SpreadElement') this.name(file, p, members);
			});
		const records = this.recordKeys();
		for (const file of this.project.files)
			rewrite(file.program, (n) => {
				if (n.type !== 'MemberExpression' && n.type !== 'OptionalMemberExpression') return;
				if (!n.computed) return;
				const key = this.text(file, n.property);
				if (key === null || !members.has(key)) return;
				const name = this.given.get(key) ?? key;
				// A key that an object literal has too may be read from a Dictionary: the types tell.
				if (records.has(key)) {
					(n as Made).named = name;
					return;
				}
				n.computed = false;
				n.property = id(name);
			});
	}

	/** Gives a member its name, when its key is one the program says. */
	private name(file: HandFile, m: Keyed, members: Set<string>): void {
		const { key } = m;
		if (!m.computed && key.type === 'Identifier') {
			members.add(key.name);
			return;
		}
		if (key.type === 'PrivateName') return;
		const text = this.text(file, key);
		// `'@vba:...'` is what the translator writes in its own classes.
		if (text === null || text.startsWith('@vba')) return;
		members.add(text);
		if (!PLAIN.test(text) && !this.given.has(text)) {
			const made = this.project.names.fresh(
				text.replace(/\W+/g, '_').replace(/^[\d_]+|_+$/g, '') || 'member',
			);
			this.given.set(text, made);
			this.project.note(file, m, `VBA has no member named ${JSON.stringify(text)}: it is ${made}`);
		}
		m.key = Object.assign(id(this.given.get(text) ?? text), { loc: key.loc });
		m.computed = false;
	}

	/** The keys of the program's plain object literals and types, which are Dictionaries. */
	private recordKeys(): Set<string> {
		const out = new Set<string>();
		for (const file of this.project.files)
			rewrite(file.program, (n, parent) => {
				if (n.type === 'ObjectProperty' && parent?.type === 'ObjectExpression') {
					if (parent.properties.some((p) => p.type === 'ObjectMethod')) return;
					const key =
						!n.computed && n.key.type === 'Identifier' ? n.key.name : this.text(file, n.key);
					if (key !== null) out.add(key);
				}
				if (n.type === 'TSPropertySignature' && n.key.type === 'StringLiteral')
					out.add(n.key.value);
			});
		return out;
	}

	private text(file: HandFile, e: B.Node): string | null {
		const v = this.value(file, e, 0);
		return v === null ? null : String(v);
	}

	/** What a constant expression is, or null for one whose value only a run tells. */
	private value(file: HandFile, e: B.Node | null | undefined, depth: number): Value | null {
		if (!e || depth > 50) return null;
		const inner = (x: B.Node): Value | null => this.value(file, x, depth + 1);
		switch (e.type) {
			case 'StringLiteral':
			case 'NumericLiteral':
				return e.value;
			case 'TSAsExpression':
			case 'TSSatisfiesExpression':
			case 'ParenthesizedExpression':
			case 'TSNonNullExpression':
				return inner(e.expression);
			case 'TemplateLiteral': {
				let out = '';
				for (const [i, q] of e.quasis.entries()) {
					out += q.value.cooked ?? q.value.raw;
					const part = e.expressions[i];
					const v = part ? inner(part) : '';
					if (v === null) return null;
					out += String(v);
				}
				return out;
			}
			case 'BinaryExpression': {
				if (e.operator !== '+') return null;
				const [a, b] = [inner(e.left), inner(e.right)];
				if (a === null || b === null) return null;
				return typeof a === 'number' && typeof b === 'number' ? a + b : `${a}${b}`;
			}
			case 'Identifier':
				return this.constant(file, e.name, (init, home) => this.value(home, init, depth + 1));
			case 'MemberExpression':
				return this.property(file, e, depth);
			default:
				return null;
		}
	}

	/** The value of a `const` that is the one declaration of its name in its file. */
	private constant<T>(
		file: HandFile,
		name: string,
		read: (init: B.Node, home: HandFile) => T | null,
	): T | null {
		const here = declarators(file, name);
		if (here.length > 1) return null;
		const [own] = here;
		if (own) return own.init ? read(own.init, file) : null;
		if (!imports(file, name)) return null;
		for (const other of this.project.files) {
			if (other === file) continue;
			const [d, ...rest] = declarators(other, name);
			if (d?.init && !rest.length) return read(d.init, other);
		}
		return null;
	}

	/** `Keys.Open` of an enum or of a const object. */
	private property(file: HandFile, e: B.MemberExpression, depth: number): Value | null {
		if (e.object.type !== 'Identifier' || e.computed || e.property.type !== 'Identifier')
			return null;
		const owner = e.object.name;
		const { name } = e.property;
		for (const home of this.project.files)
			for (const s of home.program.body) {
				const d = declared(s);
				if (d.type !== 'TSEnumDeclaration' || d.id.name !== owner) continue;
				let next: Value | null = 0;
				for (const m of d.members) {
					const v: Value | null = m.initializer ? this.value(home, m.initializer, depth + 1) : next;
					if ((m.id.type === 'Identifier' ? m.id.name : m.id.value) === name) return v;
					next = typeof v === 'number' ? v + 1 : null;
				}
			}
		if (this.isChanged(owner)) return null;
		return this.constant(file, owner, (init, home) => {
			const o = init.type === 'TSAsExpression' ? init.expression : init;
			if (o.type !== 'ObjectExpression') return null;
			const p = o.properties.find(
				(x): x is B.ObjectProperty =>
					x.type === 'ObjectProperty' &&
					!x.computed &&
					((x.key.type === 'Identifier' && x.key.name === name) ||
						(x.key.type === 'StringLiteral' && x.key.value === name)),
			);
			return p ? this.value(home, p.value, depth + 1) : null;
		});
	}

	/** Whether the program stores into a property of the object. */
	private isChanged(name: string): boolean {
		return this.project.files.some(
			({ program }) =>
				find(
					program,
					(n): n is B.AssignmentExpression =>
						n.type === 'AssignmentExpression' &&
						n.left.type === 'MemberExpression' &&
						n.left.object.type === 'Identifier' &&
						n.left.object.name === name,
				).length > 0,
		);
	}

	/** Symbols that only name members: each is a name of its own, and the variable goes. */
	private findSymbols(): void {
		for (const { program } of this.project.files)
			for (const s of [...program.body]) {
				const d = declared(s);
				if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue;
				for (const v of [...d.declarations]) {
					if (v.id.type !== 'Identifier' || v.init?.type !== 'CallExpression') continue;
					const { callee, arguments: args } = v.init;
					if (callee.type !== 'Identifier' || callee.name !== 'Symbol') continue;
					if (!this.onlyNames(v.id)) continue;
					const [says] = args;
					const base = says?.type === 'StringLiteral' && PLAIN.test(says.value) ? says.value : '';
					this.symbols.set(v.id.name, this.project.names.fresh(`${base || v.id.name}Member`));
					d.declarations.splice(d.declarations.indexOf(v), 1);
					if (!d.declarations.length) program.body.splice(program.body.indexOf(s), 1);
					this.unimport(v.id.name);
				}
			}
	}

	private onlyNames(own: B.Identifier): boolean {
		let ok = true;
		for (const { program } of this.project.files)
			rewrite(program, (n, parent, key) => {
				if (n.type !== 'Identifier' || n.name !== own.name || n === own || !parent) return;
				if (/^Import|^Export|^TSTypeQuery/.test(parent.type)) return;
				const computed = (parent as { computed?: boolean }).computed === true;
				if ((key === 'property' || key === 'key') && !computed) return;
				const named =
					(key === 'property' && /MemberExpression$/.test(parent.type)) ||
					(key === 'key' && (isMember(parent) || parent.type === 'ObjectMethod'));
				if (!named) ok = false;
			});
		return ok;
	}

	private unimport(name: string): void {
		for (const { program } of this.project.files)
			for (const s of program.body)
				if (s.type === 'ImportDeclaration' || s.type === 'ExportNamedDeclaration')
					s.specifiers = (s.specifiers as B.ImportSpecifier[]).filter(
						(x) => x.local?.name !== name,
					) as never;
	}
}

const imports = ({ program }: HandFile, name: string): boolean =>
	program.body.some(
		(s) => s.type === 'ImportDeclaration' && s.specifiers.some((x) => x.local.name === name),
	);

/** The `const` declarators of a name; two when anything else in the file has the name too. */
function declarators({ program }: HandFile, name: string): B.VariableDeclarator[] {
	const out: B.VariableDeclarator[] = [];
	const other = { type: 'VariableDeclarator' } as B.VariableDeclarator;
	rewrite(program, (n, parent) => {
		if (n.type === 'VariableDeclarator' && names(n.id).includes(name)) {
			const isConst = parent?.type === 'VariableDeclaration' && parent.kind === 'const';
			out.push(isConst && n.id.type === 'Identifier' ? n : other, ...(isConst ? [] : [other]));
		} else if (isFunction(n) && n.params.some((p) => names(p).includes(name)))
			out.push(other, other);
		else if (n.type === 'CatchClause' && names(n.param).includes(name)) out.push(other, other);
	});
	return out;
}
