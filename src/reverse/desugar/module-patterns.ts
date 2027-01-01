// `export const { PI, E: e } = Math;` at the top of a file: VBA has no statement there that takes a
// value apart, so each name is a variable with a value of its own, `const PI = Math.PI`. What is not
// a name is given to a variable first.
import type * as B from '@babel/types';
import type { Project } from './files';
import { copyOf, id, member } from './rewrite';
import { expression, type Holes } from './steps/code';

type Pattern = B.ObjectPattern | B.ArrayPattern;

const isPattern = (n: B.Node): n is Pattern =>
	n.type === 'ObjectPattern' || n.type === 'ArrayPattern';

/** An expression of generated text, with nodes of its own. */
const made = (text: string, holes: Holes): B.Expression => copyOf(expression(text, holes));

class Parts {
	readonly out: B.VariableDeclarator[] = [];

	constructor(private readonly project: Project) {}

	take(target: B.Node, value: B.Expression): void {
		if (target.type === 'AssignmentPattern') {
			const held = this.named(value);
			const other = target.right;
			this.take(target.left, made('$held === undefined ? $other : $held', { held, other }));
		} else if (target.type === 'ArrayPattern') {
			// Anything that can be walked may be taken apart so.
			const isList = value.type === 'ArrayExpression';
			const list = this.named(isList ? value : made('[...$value]', { value }));
			target.elements.forEach((e, i) => {
				if (e?.type === 'RestElement') this.take(e.argument, made('$list.slice($i)', { list, i }));
				else if (e) this.take(e, made('$list[$i]', { list, i }));
			});
		} else if (target.type === 'ObjectPattern')
			this.object(target, this.named(value, target.typeAnnotation));
		else this.declare(target, value);
	}

	private object(target: B.ObjectPattern, from: B.Expression): void {
		for (const p of target.properties) {
			if (p.type === 'ObjectProperty') {
				const key = p.key as B.Expression;
				const value =
					p.computed || key.type !== 'Identifier'
						? made('$from[$key]', { from, key })
						: member(copyOf(from), key.name);
				this.take(p.value, value);
				continue;
			}
			// `...others`: a function takes the rest, which VBA code can.
			const keys = target.properties.filter((k) => k !== p).map((k) => copyOf(k));
			const rest = this.project.names.fresh('rest');
			const own = {
				...target,
				properties: [
					...keys.map((k, i) =>
						k.type === 'ObjectProperty'
							? { ...k, shorthand: false, value: id(this.project.names.fresh(`part${i}`)) }
							: k,
					),
					{ type: 'RestElement', argument: id(rest) },
				],
			} as B.ObjectPattern;
			const f = made('(given: any) => { const taken = given; return $rest; }', { rest: id(rest) });
			const { body } = f as B.ArrowFunctionExpression;
			const [first] = (body as B.BlockStatement).body as [B.VariableDeclaration];
			(first.declarations[0] as B.VariableDeclarator).id = own;
			const taker = this.project.names.fresh('others');
			this.declare(id(taker), f);
			this.take(p.argument, made('$taker($from)', { taker: id(taker), from }));
		}
	}

	/** A name for a value that is read several times. */
	private named(value: B.Expression, type?: B.Node | null): B.Expression {
		if (value.type === 'Identifier') return value;
		const name = this.project.names.fresh('given');
		this.declare({ ...id(name), ...(type && { typeAnnotation: type }) } as B.Identifier, value);
		return id(name);
	}

	private declare(target: B.Node, value: B.Expression): void {
		this.out.push({ type: 'VariableDeclarator', id: target, init: value } as B.VariableDeclarator);
	}
}

export function modulePatterns(project: Project): void {
	for (const { program } of project.files)
		for (const s of program.body) {
			const d = s.type === 'ExportNamedDeclaration' ? s.declaration : s;
			if (d?.type !== 'VariableDeclaration') continue;
			if (!d.declarations.some((v) => isPattern(v.id))) continue;
			d.declarations = d.declarations.flatMap((v) => {
				if (!isPattern(v.id) || !v.init) return [v];
				const parts = new Parts(project);
				parts.take(v.id, v.init);
				return parts.out.map((p) => ({ ...p, loc: v.loc ?? null }));
			});
		}
}
