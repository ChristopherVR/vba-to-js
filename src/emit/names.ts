// The emitter's identifier policy: it refuses to print any identifier, runtime member or property
// name outside the allowed sets, so a lowering bug cannot produce a reference to a global.
import { RT_MEMBERS, VALUE_PROPERTIES } from '../abi/runtime-abi';

/** Mangled VBA names (`v_total`) and internal names (`$`, `$pc`). */
const IDENTIFIER = /^(?:\$[A-Za-z0-9]*|[a-z]_[a-z0-9_$]+)$/;
/** Instance fields are mangled names too. */
const FIELD = /^[a-z]_[a-z0-9_$]+$/;

export class EmitError extends Error {
	override readonly name = 'EmitError';
}

export function checkIdentifier(name: string): string {
	if (!IDENTIFIER.test(name))
		throw new EmitError(`Refusing to emit identifier ${JSON.stringify(name)}`);
	return name;
}

export function checkRtMember(name: string): string {
	if (!RT_MEMBERS.has(name)) throw new EmitError(`Unknown runtime member ${JSON.stringify(name)}`);
	return name;
}

export function checkProperty(name: string): string {
	if (!VALUE_PROPERTIES.has(name) && !RT_MEMBERS.has(name) && !FIELD.test(name)) {
		throw new EmitError(`Refusing to emit property ${JSON.stringify(name)}`);
	}
	return name;
}

export const isAllowedProperty = (name: string): boolean =>
	VALUE_PROPERTIES.has(name) || RT_MEMBERS.has(name) || FIELD.test(name);
export const isAllowedIdentifier = (name: string): boolean => IDENTIFIER.test(name);
