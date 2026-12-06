// The property name a library function has on the runtime's library table (`$.B.l_lefts`). Keys
// have the mangled-field shape the emitter and the sandbox validator accept, so no library name
// can spell `constructor` or `__proto__`.
const UNSAFE = /[^a-z0-9]/g;

export function libraryKey(runtimeName: string): string {
	return `l_${runtimeName.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(UNSAFE, '_')}`;
}
