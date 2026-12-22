// Arguments as they reach compiled code from outside it.
import type { Ref, Value } from 'vba-interpreter/runtime';

/** An argument from outside generated code: a value (passed ByVal) or a reference. */
export type LateArg = Value | Ref;
export type LateNamed = ReadonlyMap<string, LateArg>;

/** A reference has `get`; a Value never does (a runtime `Cell` also carries a declared `vt`). */
export const isRef = (a: LateArg): a is Ref => typeof (a as Partial<Ref>).get === 'function';
