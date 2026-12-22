// Calls that keep the VBA type of a number: between translated procedures, and for JavaScript that
// asks for the exact digits.
import { VT } from 'vba-interpreter/runtime';
import type { LongLong } from './types';
import { nativeVariant, nullStringValue, NumericVariant, type Variant } from './values';

// Calls between translated procedures are synchronous. Keep subtype information
// for these calls, and unwrap a numeric result at a JavaScript entry point.
let variantDepth = 0;

export function variantCall<T>(invoke: () => T): T {
	variantDepth++;
	try {
		return invoke();
	} finally {
		variantDepth--;
	}
}

export function variantResult(value: Variant): Variant {
	if (variantDepth) return value;
	return value === nullStringValue ? '' : nativeVariant(value);
}

/**
 * Call a translated standard-module LongLong function and return its exact integer as text.
 * Use the same helpers module the translation imports.
 */
export function exactLongLongResult(invoke: () => LongLong): string {
	const result: unknown = variantCall(invoke);
	if (result instanceof NumericVariant) {
		const value = NumericVariant.unwrap(result);
		if (value.vt === VT.LongLong) return value.v.toString();
	}
	if (typeof result === 'number' && Number.isSafeInteger(result)) return String(result);
	throw new TypeError('Expected an exact LongLong result from the translated function');
}

/** `variantCall` for a function that waits: numeric subtypes last until it has answered. */
export async function variantCallAsync<T>(invoke: () => T | Promise<T>): Promise<T> {
	variantDepth++;
	try {
		return await invoke();
	} finally {
		variantDepth--;
	}
}

/** `exactLongLongResult` for a function that waits. */
export async function exactLongLongResultAsync(
	invoke: () => LongLong | Promise<LongLong>,
): Promise<string> {
	const result = await variantCallAsync(invoke);
	return exactLongLongResult(() => result);
}
