/**
 * `import { ... } from 'vba-to-js/helpers'`
 *
 * The small runtime library code translated from VBA imports: the VBA type aliases, `Ref` for
 * ByRef parameters, VBA arrays, the library functions under their VBA names, the Variant
 * operators, `Err`, `Debug`, `Collection` and the built-in constants. Each helper is a thin
 * wrapper over `vba-interpreter/runtime`, so translated code computes what VBA computes.
 * `configureHelpers` sets the regional settings, the Debug.Print sink, the dialogs and the
 * platform the file functions (`Dir`, `Kill`, `FileLen`, ...) work over, which must answer
 * synchronously: a `MemoryFileSystem` (exported here too, so standalone helpers need nothing
 * installed). File statements require this explicit in-memory platform.
 *
 * @module helpers
 */
export { configureHelpers, session, type FormHost, type HelperOptions } from './session';
export { VbaFiles } from './files';
export * from './types';
export type { VbaTypeName } from '../bridge/types';
export {
	Empty,
	Missing,
	Nothing,
	Null,
	VbDate,
	VbErrorValue,
	VbNull,
	ZeroDate,
	asNumericVariant,
	nativeVariant,
	fromValue,
	optionalValue,
	toValue,
	unwrapOptionalValue,
	type Variant,
	type VbObject,
} from './values';
export {
	exactLongLongResult,
	exactLongLongResultAsync,
	variantCall,
	variantCallAsync,
	variantResult,
} from './variant-calls';
export {
	ArrayOf,
	ArrayOfBaseOne,
	VbaArrayOf,
	Erase,
	LBound,
	ReDim,
	ReDimPreserve,
	ReDimPreserveVariant,
	lockedRef,
	unlocked,
	UBound,
	asByteArray,
	copy,
	copyArray,
	copyArray as copyArgument,
	newArray,
	newFixedStringArray,
	newObjectArray,
	redimmed,
	redimmedLike,
	asArray,
	arrayRef,
	type ArrayBound,
	type ElementType,
} from './arrays';
export { autoFields, countedRecord } from './record-fields';
export { isVbArray } from './array-store';
export { paramArray } from './param-array';
export { machineState } from './machine-state';
export { LSetRecord } from './record';
export { Text, VariantMath } from './library-adapter';
export * from './implicit';
export { checkSingle, roundSingle } from './single';
export { asObject, setReference } from './object-checks';
export * from './library-text';
export * from './library-other';
export { CallByName } from './call-by-name';
export * from './library-basic';
export * from './operators';
export * from './constants';
export { MemoryFileSystem, browserPlatform } from '../browser/index';
export {
	Collection,
	Debug,
	End,
	Err,
	Spc,
	Tab,
	autoNew,
	predeclared,
	declared,
	isTrappable,
	notTranslated,
} from './objects';
export { Erl, Error$, ErrorText } from './errors';
export { trappedError } from './trapped';
export { Load, Unload, VbForm, defaultForm } from './forms';
export { loadedForms } from './user-forms';
export { VbEvent, hookEvents, watchEvents } from './events';
export {
	beginObjects,
	syncObjects,
	syncObjectsAsync,
	tested,
	testedAsync,
	heldObject,
	heldOperand,
	slotRef,
	failObjects,
	finishObjects,
	finishObjectsAsync,
	moduleObjects,
	withSubject,
	escapeReference,
	releaseLocals,
	replaceLocal,
} from './lifetime';
export { objectRef, objectRefCopy, ownObjects } from './counted';
export {
	exactArray,
	exactCell,
	exactInteger,
	exactText,
	exactRecord,
	exactVariant,
	fromExact,
	hostNumber,
	useExactNumbers,
	type ExactForm,
	type ExactInput,
	type ExactShape,
	type ExactType,
} from './exact';
export { dateLit } from './dates';
export {
	foldedDouble,
	numericLiteral,
	doubleOperand,
	intrinsicCDbl,
	finishCurrency,
	intrinsicCCur,
} from './numbers';
export {
	extendedDouble,
	negateDouble,
	intrinsicDouble,
	finishDouble,
} from 'vba-interpreter/runtime';
export { boundArgs, namedArg, orderedArgs } from './runtime-object';
export { AddressOf, NullString, StrPtr, VarPtr, InputBoxText, copyRecord } from './addresses';
export { lateRef, passedOn } from './late-args';
export { keptItem } from './kept-item';
export {
	convertedRef,
	refItem,
	unlent,
	unlentAsync,
	withArrayRefs,
	withArrayRefsAsync,
} from './byref';
export {
	LSet,
	LSetRef,
	MidBSet,
	MidBSetRef,
	MidSet,
	MidSetRef,
	RSet,
	RSetRef,
	refMidItem,
	vbCall,
	vbIndex,
	vbInvoke,
	vbMember,
	vbReceiver,
	vbRequireObject,
} from './statements';
export { vbFirst, vbFirstAsync } from './first';
export { vbLetDefault, vbSetMember, vbStoreArray, vbStoreIndex, vbStoreProperty } from './stores';
export { forBounds, loopBound } from './for-bounds';
export { eachOf, eachOfAsync } from './each-of';
export { each, nextCounter, onBranch, popReturn } from './loops';
// The awaited forms asynchronous translations use (`async: true`). They come last, so that a
// project translated without them gets the same helpers file as before.
export { VbaFilesAsync } from './async-files';
export * from './async-control';
export * from './async-forms';
export * from './async-library';
export {
	asVariantAsync,
	basicValueAsync,
	eachAsync,
	forBoundsAsync,
	refIndexAsync,
	vbCallAsync,
	vbIndexAsync,
	vbInvokeAsync,
	vbMemberAsync,
} from './async-members';
export {
	putRef,
	vbAssign,
	vbLetDefaultAsync,
	vbSetMemberAsync,
	vbStoreArrayAsync,
	vbStoreIndexAsync,
} from './async-stores';
export {
	inspectValue,
	readItems,
	readOperand,
	readValue,
	readValues,
	readValuesAt,
} from './async-values';
export { nullText, nullTextRef, nullVariant, textRef } from './null-text';
export { lentRef, refIndex, typedRef } from './typed-ref';
