// Objects of the program's own classes, whose members take references to the caller's variables.
import type { MaybePromise, Value } from 'vba-interpreter/runtime';
import type { LateArg, LateNamed } from './late-arg';

/** Marks objects that take late-bound arguments with references (compiled class instances). */
export const LATE_TARGET: unique symbol = Symbol('vba-to-js.lateTarget');

export interface LateTarget {
	readonly [LATE_TARGET]: true;
	invoke(
		kind: 'get' | 'call',
		name: string,
		args: readonly LateArg[],
		named?: LateNamed,
	): MaybePromise<Value>;
	storesResult(name: string): boolean;
	storeMember(
		kind: 'let' | 'set',
		name: string,
		args: readonly LateArg[],
		value: Value,
		named?: LateNamed,
	): MaybePromise<void>;
}

export const isLateTarget = (o: object): o is LateTarget => LATE_TARGET in o;
