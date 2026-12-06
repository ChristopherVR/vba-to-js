/**
 * `import { ... } from 'vba-to-js/host'`
 *
 * What a host needs to run a compiled program: `hostClass` and the value functions to build the
 * objects a macro sees (`Range`, `Application`, a sink for its output), and the types of the
 * program, its options and its results, and of the platform a program's file work reaches. A
 * standalone module written by `compileToModule` exports
 * the same names from the runtime it carries, so a host of such a module imports them from it.
 *
 * ```ts
 * import { compileProgram } from 'vba-to-js/compile';
 * import { hostClass, toStr, vStr } from 'vba-to-js/host';
 *
 * const sheet = hostClass<{ cells: Map<string, string> }>({
 *   name: 'Worksheet',
 *   members: {
 *     Cell: {
 *       get: (s, [a]) => vStr(s.cells.get(toStr(a)) ?? ''),
 *       let: (s, [a], v) => void s.cells.set(toStr(a), toStr(v)),
 *     },
 *   },
 * });
 * const program = compileProgram({ modules, globals: { Sheet1: sheet({ cells: new Map() }) } });
 * ```
 *
 * @module host
 */
export {
	DEFAULT_EXEC_LIMITS,
	type VbaExecLimits,
	type VbaProcedure,
	type VbaProgram,
	type VbaProgramDiagnostic,
	type VbaProgramOptions,
	type VbaRunError,
	type VbaRunResult,
	type VbaRunStatus,
	type VbaSessionOptions,
	type VbaSourceModule,
	type VbaStackFrame,
} from 'vba-interpreter/exec';
export {
	EMPTY,
	FALSE,
	MISSING,
	NOTHING,
	NULL,
	TRUE,
	VT,
	VbaRuntimeError,
	boolText,
	dateToStr,
	fromJs,
	hostClass,
	newCollection,
	scalar,
	toBool,
	toDbl,
	toLng,
	toStr,
	vBool,
	vCur,
	vDate,
	vDbl,
	vInt,
	vLng,
	vObj,
	vStr,
	type ClassDef,
	type DebugSink,
	type EventSink,
	type MemberDef,
	type Value,
	type VbaObject,
	type VbaUi,
} from 'vba-interpreter/runtime';
// What a program's file statements, `Environ`, clock and `CreateObject` reach (`session.platform`).
// `vba-to-js/browser` and `vba-to-js/node` build the platforms; these are their types, for a host
// that writes its own file system.
export {
	DEFAULT_FILE_LIMITS,
	SANDBOX_PLATFORM,
	type VbaDirEntry,
	type VbaFileAttributes,
	type VbaFileLimits,
	type VbaFilePath,
	type VbaFileStat,
	type VbaFileSystem,
	type VbaObjectFactory,
	type VbaPlatform,
} from 'vba-interpreter/runtime';
