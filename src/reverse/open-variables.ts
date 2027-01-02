// Variables of plain JavaScript that are given more than one kind of value:
//
//   let value = !option.negate; ... value = option.parse(text);
//
// VBA would turn what it stores into the type of the first value, without a word: they are a
// Variant. In TypeScript the compiler has seen to it that the kind stays the same.
import type * as B from '@babel/types';
import { plain } from './array-changes';
import type { HandFile } from './desugar/files';
import { isMember, memberName } from './desugar/methods';
import { nameOf } from './desugar/name-index';
import { find, typed } from './desugar/rewrite';
import { Bindings, type Binding } from './desugar/steps/bindings';
import { keyword } from './desugar/support-call';
import type { StaticTypes } from './static-types';

type Kind = 'text' | 'number' | 'boolean';

const COMPARES = /^(?:[=!]==?|[<>]=?|in|instanceof)$/;
const NUMBER_NAMES = /^(?:Double|Long|Integer|Single)$/;
/** Members that are a number, a text or a Boolean whatever has them. */
const NUMBERS =
	/^(?:length|size|(?:last)?[iI]ndexOf|findIndex|findLastIndex|charCodeAt|codePointAt|localeCompare|getTime|get(?:UTC)?(?:Date|Day|Hours|Minutes|Month|Seconds|FullYear|Milliseconds))$/;
const TEXTS =
	/^(?:join|toFixed|toString|toISOString|trim|trimStart|trimEnd|toUpperCase|toLowerCase|padStart|padEnd|charAt|substr|substring|repeat|stringify|fromCharCode)$/;
const TESTS =
	/^(?:includes|startsWith|endsWith|test|some|every|isArray|isInteger|isNaN|isFinite|hasOwn|hasOwnProperty)$/;
const CALLED: Readonly<Record<string, Kind>> = {
	...{ Number: 'number', parseInt: 'number', parseFloat: 'number' },
	...{ String: 'text', Boolean: 'boolean', isNaN: 'boolean' },
};

class OpenVariables {
	/** The variables that begin with a plain value, and its kind. */
	private readonly kinds = new Map<Binding, Kind>();
	private readonly bindings: readonly Bindings[];

	constructor(
		programs: readonly B.Program[],
		/** What the types of the program tell, once there are any. */
		private readonly types: StaticTypes | null,
	) {
		this.bindings = programs.map((p) => new Bindings(p));
		const all = this.bindings.flatMap((b) => [...b.all()]);
		for (const b of all) {
			if (b.node.type !== 'VariableDeclarator' || b.node.id.type !== 'Identifier') continue;
			const { id, init } = b.node;
			if (id.typeAnnotation || !init || !b.uses.some((u) => u.write === 'body')) continue;
			const kind = this.kindOf(init);
			if (kind) this.kinds.set(b, kind);
		}
	}

	/** Those that get something else than they begin with, as far as can be told. */
	*find(isAsked = (_: Binding): boolean => true): Generator<B.Identifier> {
		for (let isMore = true; isMore;) {
			isMore = false;
			for (const [b, kind] of this.kinds) {
				if (b.uses.every((u) => !u.write || this.keeps(u.parent, u.id, kind))) continue;
				this.kinds.delete(b);
				isMore = true;
				if (isAsked(b)) yield (b.node as B.VariableDeclarator).id as B.Identifier;
			}
		}
	}

	/** The fields that begin with a plain value and get another kind: `level = 1`. */
	fields(programs: readonly B.Program[]): B.ClassProperty[] {
		const all = programs.flatMap((p) =>
			find(p, (n): n is B.ClassProperty => n.type === 'ClassProperty'),
		);
		const open = all.filter((f) => !f.typeAnnotation && !f.computed && f.value);
		if (!open.length) return [];
		const stores = new Map<string, B.Node[]>();
		for (const p of programs)
			for (const n of find(p, (x): x is B.Node => !!storedIn(x))) {
				const name = memberName(storedIn(n) as B.MemberExpression) ?? '';
				stores.set(name, [...(stores.get(name) ?? []), n]);
			}
		return open.filter((f) => {
			const kind = this.kindOf(f.value as B.Node);
			const places = stores.get(nameOf(f.key) ?? '') ?? [];
			return kind && !places.every((n) => this.keeps(n, storedIn(n) as B.Node, kind));
		});
	}

	/** Whether a place that stores into a variable leaves it the kind it has. */
	private keeps(p: B.Node, id: B.Node, kind: Kind): boolean {
		if (p.type === 'UpdateExpression') return kind === 'number';
		if (p.type !== 'AssignmentExpression' || p.left !== id) return false;
		if (p.operator === '+=' && kind === 'text') return true;
		// (`total += item.price`: who knows what is added to a number, but it is one.)
		const added = p.operator === '+=' ? p.right : addedTo(p, id);
		if (kind === 'number' && added) return !/^(?:text|boolean)$/.test(this.kindOf(added) ?? '');
		if (/^(?:=|\+=|\|\|=|&&=|\?\?=)$/.test(p.operator)) return this.kindOf(p.right) === kind;
		return kind === 'number';
	}

	private kindOf(node: B.Node): Kind | null {
		const e = plain(node);
		switch (e.type) {
			case 'StringLiteral':
			case 'TemplateLiteral':
				return 'text';
			case 'NumericLiteral':
			case 'UpdateExpression':
				return 'number';
			case 'BooleanLiteral':
				return 'boolean';
			case 'UnaryExpression':
				if (e.operator === 'typeof') return 'text';
				if (e.operator === 'void') return null;
				return /^(?:!|delete)$/.test(e.operator) ? 'boolean' : 'number';
			case 'BinaryExpression': {
				if (COMPARES.test(e.operator)) return 'boolean';
				if (e.operator !== '+') return 'number';
				const [a, b] = [this.kindOf(e.left), this.kindOf(e.right)];
				if (a === 'text' || b === 'text') return 'text';
				return a && b ? 'number' : null;
			}
			case 'LogicalExpression':
				return this.both(e.left, e.right);
			case 'ConditionalExpression':
				return this.both(e.consequent, e.alternate);
			case 'AssignmentExpression':
				return e.operator === '=' ? this.kindOf(e.right) : this.kindOf(e.left);
			case 'Identifier': {
				const b = this.bindings.map((all) => all.of(e)).find(Boolean);
				return (b && this.kinds.get(b)) ?? this.said(e);
			}
			default:
				return this.said(e) ?? this.named(e);
		}
	}

	private both(a: B.Node, b: B.Node): Kind | null {
		const kind = this.kindOf(a);
		return kind === this.kindOf(b) ? kind : null;
	}

	/** What the types of the program tell. */
	private said(e: B.Node): Kind | null {
		const t = this.types?.of(e);
		if (!t || t.list || t.array || t.object || t.missing || t.nullable) return null;
		if (NUMBER_NAMES.test(t.name)) return 'number';
		return t.name === 'String' ? 'text' : t.name === 'Boolean' ? 'boolean' : null;
	}

	/** What the name of a member or a function tells. */
	private named(e: B.Node): Kind | null {
		const isCall = e.type === 'CallExpression';
		const m = isCall ? e.callee : e;
		if (!isMember(m)) return isCall ? (CALLED[nameOf(m) ?? ''] ?? null) : null;
		const name = m.computed ? null : memberName(m);
		if (!name) return null;
		if (nameOf(m.object) === 'Math') return 'number';
		if (!isCall) return /^(?:length|size)$/.test(name) ? 'number' : null;
		return NUMBERS.test(name)
			? 'number'
			: TEXTS.test(name)
				? 'text'
				: TESTS.test(name)
					? 'boolean'
					: null;
	}
}

/** `x` of `total = total + x`. */
function addedTo(p: B.AssignmentExpression, id: B.Node): B.Node | null {
	const sum = p.operator === '=' ? plain(p.right) : null;
	const name = nameOf(id);
	if (!name || sum?.type !== 'BinaryExpression' || sum.operator !== '+') return null;
	return nameOf(sum.left) === name ? sum.right : null;
}

/** `box.level` in `box.level = x` and `box.level++`. */
function storedIn(n: B.Node): B.Node | null {
	const to =
		n.type === 'AssignmentExpression' ? n.left : n.type === 'UpdateExpression' ? n.argument : null;
	return to && isMember(to) ? to : null;
}

/**
 * The same for the fields of classes, and for variables that functions inside others change, which
 * may become a field. This comes before there are types.
 */
export function openFields(files: readonly HandFile[]): void {
	const programs = files.filter((f) => f.untyped).map((f) => f.program);
	if (!programs.length) return;
	const all = new OpenVariables(programs, null);
	for (const f of all.fields(programs)) f.typeAnnotation = typed(keyword('Any'));
	for (const id of all.find((b) => b.uses.some((u) => u.write && u.fns[0] !== (b.fn ?? undefined))))
		id.typeAnnotation = typed(keyword('Any'));
}

/** Declares them as `any`, and gives their names. */
export function openVariables(programs: readonly B.Program[], types: StaticTypes): B.Identifier[] {
	const found = programs.length ? [...new OpenVariables(programs, types).find()] : [];
	for (const id of found) id.typeAnnotation = typed(keyword('Any'));
	return found;
}
