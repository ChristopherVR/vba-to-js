// Test helper: the JSON shape of a parsed VBA module, as the comparison walks it.
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Obj = { [k: string]: Json };

export const isObj = (v: Json | undefined): v is Obj =>
	!!v && typeof v === 'object' && !Array.isArray(v);
