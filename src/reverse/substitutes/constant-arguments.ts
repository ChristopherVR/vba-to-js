// Arguments that the translation itself has to know: a locale, and the options that go with one.
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import type { Options } from './locale-patterns';

export class ConstantArguments {
	constructor(private readonly x: ExpressionWriter) {}

	/** A constant locale, '' for none, null for one that is no constant. */
	locale(e: B.Node | undefined): string | null {
		if (!e || (e.type === 'Identifier' && e.name === 'undefined')) return '';
		if (e.type === 'ArrayExpression' && e.elements.length === 1)
			return this.locale(e.elements[0] ?? undefined);
		const c = this.constant(e);
		return c?.type === 'StringLiteral' && c.value ? c.value : null;
	}

	/** Constant options, {} for none, null for ones that are not constant. */
	options(e: B.Node | undefined): Options | null {
		if (!e || (e.type === 'Identifier' && e.name === 'undefined')) return {};
		const o = this.constant(e);
		if (o?.type !== 'ObjectExpression') return null;
		const out: Record<string, string | number | boolean> = {};
		for (const p of o.properties) {
			if (p.type !== 'ObjectProperty' || p.computed || p.key.type !== 'Identifier') return null;
			const v = this.constant(p.value);
			if (
				v?.type === 'StringLiteral' ||
				v?.type === 'NumericLiteral' ||
				v?.type === 'BooleanLiteral'
			)
				out[p.key.name] = v.value;
			else return null;
		}
		return out;
	}

	/** A literal, or what a constant of the module that is not shadowed was given. */
	private constant(e: B.Node): B.Node | null {
		if (e.type === 'TSAsExpression' || e.type === 'TSSatisfiesExpression')
			return this.constant(e.expression);
		if (e.type !== 'Identifier') return e;
		if (this.x.proc.locals.has(e.name.toLowerCase())) return null;
		for (const s of this.x.ctx.info.source.program?.body ?? []) {
			const d = s.type === 'ExportNamedDeclaration' && s.declaration ? s.declaration : s;
			if (d.type !== 'VariableDeclaration' || d.kind !== 'const') continue;
			for (const v of d.declarations)
				if (v.id.type === 'Identifier' && v.id.name === e.name && v.init)
					return v.init.type === 'Identifier' ? null : this.constant(v.init);
		}
		return null;
	}
}
