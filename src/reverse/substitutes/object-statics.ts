// `Object.keys`, `Object.values`, `Object.entries`, `Object.assign`, `Object.freeze` and
// `Object.seal` on an object literal (a Dictionary): its `Keys`, its `Items`, `TsSupport.Entries`,
// `TsSupport.AssignObject`, and the Dictionary itself (it cannot be frozen).
import type * as B from '@babel/types';
import type { ExpressionWriter } from '../expressions';
import { assignFields, copied, fieldsAsRecord, ownerOf } from './class-members';
import { isOpenRecord } from '../key-order';
import { typeOfMarks } from '../support-values';
import { listable } from './shown-fields';
import { atom, PREC, wrap, type Out } from '../syntax';
import type { VbaType } from '../types';

/** Whether the keys of an object must be asked for in TypeScript's order: some may be numbers. */
export const listsInOrder = (x: ExpressionWriter, t: VbaType | null): boolean =>
	x.ctx.handwritten &&
	x.ctx.program.wholeKeys &&
	(!t?.dict || t.dict === 'record') &&
	isOpenRecord(t);

/** What lists the keys and values of a value that may be a list. */
const OF_ANY: Readonly<Record<string, string>> = {
	keys: 'KeysOf',
	values: 'ItemsOfAny',
	entries: 'EntriesOfAny',
};

/** `Object.name(args)` with a VBA form, or null. */
export function objectStatic(
	x: ExpressionWriter,
	e: B.CallExpression,
	name: string,
	args: readonly B.Expression[],
): Out | null {
	const first = args[0];
	if (!first) return null;
	if (name === 'create' && first.type === 'NullLiteral' && args.length === 1)
		return atom(x.ctx.generated.support.call('NewObject') + '()');
	if (ownerOf(x, first) && /^(?:keys|values|entries)$/.test(name)) {
		const withFunctions = name !== 'keys' && !fieldsAsRecord(x, first);
		const fields = fieldsAsRecord(x, first, name === 'keys' || withFunctions);
		// (A method of an object literal is listed as what console.log says of it.)
		if (withFunctions && fields) x.ctx.generated.support.replace(typeOfMarks());
		if (fields && name === 'entries')
			return atom(`${x.ctx.generated.support.call('Entries')}(${fields})`);
		if (fields) return atom(`${fields}.${name === 'keys' ? 'Keys' : 'Items'}`);
	}
	const assigned = name === 'assign' && x.ctx.handwritten ? assignFields(x, e, args) : null;
	if (assigned) return assigned;
	if (ownerOf(x, first) && /^(?:freeze|seal)$/.test(name)) {
		x.ctx.substitute(e, `Object.${name} is left out: a VBA object cannot be frozen`);
		return x.write(first);
	}
	if (ownerOf(x, first))
		return x.unsupported(e, `Object.${name} of a class instance has no VBA form: name its members`);
	if (name === 'assign' && x.kindOf(first)?.callable)
		return atom(
			`${x.ctx.generated.support.call('FunctionWith')}(${args.map((a) => x.text(a)).join(', ')})`,
		);
	// (Written where it is used: what an argument needs ahead of the statement comes once.)
	const of = (): string => wrap(x.write(first), PREC.atom);
	const kind = x.kindOf(first);
	const isOrdered = listsInOrder(x, kind);
	const { support } = x.ctx.generated;
	// A value of no known type may be a list, whose keys are its places.
	const any = OF_ANY[name];
	if (any && x.ctx.handwritten && (!kind || kind.array || kind.name === 'Variant'))
		return atom(
			`${support.call(any)}(${kind?.array ? x.text(first) : listable(x.ctx, x.text(first))})`,
		);
	switch (name) {
		case 'keys':
			return atom(isOrdered ? `${support.call('KeysInOrder')}(${of()})` : `${of()}.Keys`);
		case 'values':
			return atom(isOrdered ? `${support.call('ItemsInOrder')}(${of()})` : `${of()}.Items`);
		case 'entries':
			return atom(`${support.call(isOrdered ? 'EntriesInOrder' : 'Entries')}(${of()})`);
		case 'fromEntries':
			return atom(
				`${x.ctx.generated.support.call('FromEntries')}(${x.text(x.sub.inside.walked(first))})`,
			);
		case 'assign': {
			x.ctx.substitute(e, 'Object.assign copies the items of each Dictionary into the first');
			const target = of();
			const rest = args.slice(1).map((a) => copied(x, a));
			// (`Object.assign(e, { code })` of an error, and of any other object of a class.)
			const isOpen = x.types.isUnknown(first) || kind?.error;
			const isAny = x.ctx.handwritten && isOpen && x.ctx.program.classes.size;
			return atom(
				`${support.call(isAny ? 'AssignAny' : 'AssignObject')}(${[target, ...rest].join(', ')})`,
			);
		}
		case 'freeze':
		case 'seal':
			x.ctx.substitute(e, `Object.${name} is left out: a Dictionary cannot be frozen`);
			return atom(of());
		default:
			return null;
	}
}
