// The little type inference the reverse translator needs: the VBA type of a TypeScript
// expression, from literals, the declarations in scope, class members and call results. It
// decides `&` against `+`, `Is` against `=` and `Set` against a plain store.
import type * as B from '@babel/types';
import type { ExpressionWriter } from './expressions';
import type { ClassInfo } from './program-info';
import { VARIANT, type VbaType } from './types';

const lower = (s: string): string => s.toLowerCase();
const typeNamed = (name: string, object = false): VbaType => ({ ...VARIANT, name, object });
const STRING = typeNamed('String');
const BOOLEAN = typeNamed('Boolean');

export class TypeInference {
	constructor(private readonly x: ExpressionWriter) {}

	private get proc() {
		return this.x.proc;
	}

	private get ctx() {
		return this.x.ctx;
	}

	private get calls() {
		return this.x.calls;
	}

	/** Whether an expression is a string, as far as the types tell. */
	isString(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && !t.array && t.name === 'String';
	}

	/** Whether an expression is an object reference (so `=` is `Is` and a store is `Set`). */
	isObject(e: B.Node): boolean {
		const t = this.kindOf(e);
		return !!t && !t.array && t.object;
	}

	/** The VBA type of an expression, when the declarations tell it; null when unknown. */
	kindOf(e: B.Node): VbaType | null {
		switch (e.type) {
			case 'StringLiteral':
			case 'TemplateLiteral':
				return STRING;
			case 'NumericLiteral':
				return typeNamed(Number.isInteger(e.value) ? 'Long' : 'Double');
			case 'BooleanLiteral':
				return BOOLEAN;
			case 'NullLiteral':
			case 'ThisExpression':
				return typeNamed('Object', true);
			case 'NewExpression':
				return typeNamed(e.callee.type === 'Identifier' ? e.callee.name : 'Object', true);
			case 'Identifier': {
				if (e.name === 'Nothing') return typeNamed('Object', true);
				return this.proc.lookup(e.name)?.type ?? null;
			}
			case 'MemberExpression': {
				if (e.computed) {
					const t = this.kindOf(e.object);
					return t?.array
						? t.rank > 1
							? { ...t, rank: t.rank - 1 }
							: { ...t, array: false, rank: 0 }
						: null;
				}
				const prop = e.property.type === 'Identifier' ? e.property.name : '';
				if (e.object.type === 'Identifier' && prop === 'value') {
					const v = this.proc.lookup(e.object.name);
					if (v?.ref) return v.type;
				}
				const owner =
					e.object.type === 'ThisExpression' ? this.ctx.info.cls : this.classOf(e.object);
				return owner?.members.get(lower(prop))?.type ?? null;
			}
			case 'CallExpression':
				return this.calls.resultType(e);
			case 'BinaryExpression':
				if (e.operator === '+')
					return this.isString(e.left) || this.isString(e.right) ? STRING : null;
				if (['===', '!==', '==', '!=', '<', '<=', '>', '>=', 'instanceof'].includes(e.operator))
					return BOOLEAN;
				return null;
			case 'TSAsExpression':
			case 'TSNonNullExpression':
			case 'ParenthesizedExpression':
				return this.kindOf(e.expression);
			default:
				return null;
		}
	}

	/** The class of an object expression, when its type names one of the program. */
	classOf(e: B.Node): ClassInfo | null {
		const t = this.kindOf(e);
		return t?.object ? (this.ctx.program.classes.get(lower(t.name)) ?? null) : null;
	}
}
