// Object expressions: `Me`, `New C`, `TypeOf x Is T` and `obj!key` (the default member called
// with the key as a String).
import type {
	DictionaryAccess,
	MeExpression,
	NewExpression,
	TypeOfExpression,
} from 'vba-interpreter/lang';
import { OBJECT, scalarType, VARIANT, type StaticType } from 'vba-interpreter/semantic';
import { array, lit, prop, rtCall } from '../../ir/build';
import type { JsExpr } from '../../ir/nodes';
import { ME, type ProgramContext } from '../context';
import { LowerError } from '../errors';
import type { Lowering } from '../lowering';
import type { Lowered } from '../repr';

export class ObjectLowerer {
	constructor(private readonly L: Lowering) {}

	me(e: MeExpression): Lowered {
		if (!this.L.ctx.module.hasMe) throw new LowerError('Invalid use of Me', e.span);
		return { expr: prop(ME, 'value'), repr: { kind: 'value', vt: 9 }, type: OBJECT };
	}

	create(e: NewExpression): Lowered {
		const t = this.L.typeOf(e);
		const type = t.kind === 'object' ? t : { ...OBJECT, className: e.type.name };
		return { expr: this.newOf(type), repr: { kind: 'value', vt: 9 }, type: t };
	}

	/** A new object of a class: a class module, VBA's Collection, or a class the host creates. */
	newOf(t: Extract<StaticType, { kind: 'object' }>): JsExpr {
		const module = t.classModule ? this.L.ctx.bound.module(t.classModule) : null;
		const cls = module ? this.L.ctx.program.classes.get(module) : undefined;
		if (module && cls) return this.newInstance(cls);
		const created = createObject(this.L.ctx.program, t);
		// A Collection is created synchronously; a host class may answer with a Promise.
		return isCollection(t) ? created : this.L.settle(created);
	}

	/** `New C` for a class module: a Promise only when its Class_Initialize waits. */
	newInstance(cls: JsExpr): JsExpr {
		return this.L.settle(rtCall('newObj', cls));
	}

	typeOf(e: TypeOfExpression): Lowered {
		const v = this.L.value(e.expression);
		return {
			expr: rtCall('typeIs', v, lit(e.type.name)),
			repr: { kind: 'raw', vt: 11 },
			type: scalarType('Boolean'),
		};
	}

	dictionary(e: DictionaryAccess): Lowered {
		const o = this.L.exprs.names.object(e);
		const key = rtCall('vStr', lit(e.key.name));
		return {
			expr: this.L.settle(rtCall('mget', o, lit(''), array([key]))),
			repr: { kind: 'value', vt: 12 },
			type: VARIANT,
		};
	}
}

const isCollection = (t: Extract<StaticType, { kind: 'object' }>): boolean =>
	!t.dataStruct && /^(vba\.)?collection$/i.test(t.className ?? '');

/**
 * Creates an object of `t` without settling it (the result may be a Promise when a class's
 * Class_Initialize or the host is asynchronous): a class module, VBA's Collection, or a class
 * the host's global object creates.
 */
export function createObject(
	program: ProgramContext,
	t: Extract<StaticType, { kind: 'object' }>,
): JsExpr {
	const module = t.classModule ? program.bound.module(t.classModule) : null;
	const cls = module ? program.classes.get(module) : undefined;
	if (cls) return rtCall('newObj', cls);
	if (t.dataStruct) return rtCall('newData', lit(t.dataStruct));
	if (isCollection(t)) return rtCall('newColl');
	// Any other class is a library's or the host's; error 429 when neither has it.
	const name = t.className ?? '';
	return rtCall('newLib', lit(t.qualifiedName ?? name), lit(name));
}
