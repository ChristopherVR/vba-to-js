// The names of asynchronous translated code (`translateModules` with `async`): which helpers have
// a form that is awaited (`MsgBox` is `MsgBoxAsync`), which read the default member of an object
// they are given, and which keep the object. The translator awaits by these lists, the helpers
// export the forms, and the reverse translator reads them back as the plain ones.

/** The awaited form of a helper: `MsgBoxAsync` for `MsgBox`. */
export const asyncName = (helper: string): string => `${helper}Async`;

/** Library functions that wait on the host: dialogs, files, settings, other programs. */
export const WAITING_LIBRARY: ReadonlySet<string> = new Set([
	...['MsgBox', 'InputBox', 'DoEvents', 'CallByName', 'Shell', 'SendKeys', 'AppActivate'],
	...['CreateObject', 'GetObject', 'GetSetting', 'SaveSetting', 'DeleteSetting', 'GetAllSettings'],
	...['Dir', 'Dir$', 'FileDateTime', 'FileLen', 'GetAttr', 'ChDir', 'FileCopy', 'Kill', 'MkDir'],
	...['RmDir', 'SetAttr', 'Reset', 'InputBoxText', 'newObject'],
]);

/** `Load` and `Unload` of a form, whose handlers and host object may wait. */
export const WAITING_FORMS: ReadonlySet<string> = new Set(['Load', 'Unload']);

/** Late-bound accesses: they wait unless the first argument is known not to (an array). */
export const WAITING_ACCESS: ReadonlySet<string> = new Set([
	...['vbCall', 'vbInvoke', 'vbMember', 'vbIndex', 'refIndex'],
	...['vbSetMember', 'vbStoreIndex', 'vbLetDefault', 'asVariant', 'basicValue', 'forBounds'],
]);

/** Helpers that call back into the procedure: they wait when the function they are given does. */
export const WAITING_CALLBACK: ReadonlySet<string> = new Set([
	...['variantCall', 'withArrayRefs', 'boundArgs', 'vbStoreProperty', 'vbFirst', 'unlent'],
]);

/** The end of an object's life: they wait when a Class_Terminate of the project does. */
export const WAITING_LIFETIME: ReadonlySet<string> = new Set([
	...['syncObjects', 'tested', 'finishObjects'],
]);

/** Every helper with an awaited form, the others being reached another way (see the translator). */
export const ASYNC_FORMS: ReadonlySet<string> = new Set([
	...WAITING_LIBRARY,
	...WAITING_ACCESS,
	...WAITING_CALLBACK,
	...WAITING_LIFETIME,
	...WAITING_FORMS,
	...[
		'each',
		'eachOf',
		'machineState',
		'autoNew',
		'predeclared',
		'defaultForm',
		'exactLongLongResult',
	],
	...['Err', 'Debug', 'VbaFiles', 'VbEvent', 'vbStoreArray'],
]);

/** The plain name of an awaited helper (`MsgBox` for `MsgBoxAsync`), or undefined. */
export function plainName(helper: string): string | undefined {
	const name = helper.endsWith('Async') ? helper.slice(0, -'Async'.length) : '';
	return ASYNC_FORMS.has(name) ? name : undefined;
}

/** A For Each that empties its variable when it ends. */
export const EACH_OF = 'eachOf';
/** Reads the default members of a helper's arguments before it runs. */
export const READ_VALUE = 'readValue';
/** The same for a Variant that an operator takes. */
export const READ_OPERAND = 'readOperand';
export const READ_VALUES = 'readValues';
export const READ_VALUES_AT = 'readValuesAt';
export const INSPECT_VALUE = 'inspectValue';
/** `Join(await readItems(list))`: the array with the values of the objects in it. */
export const READ_ITEMS = 'readItems';
/** Functions that read the elements of their first argument, an array. */
export const READS_ITEMS: ReadonlySet<string> = new Set(['Join', 'Filter']);
/** `await vbNew(Score)`: an object whose Class_Initialize waits; `vbNew(Dialog, LoadAsync)`: a form. */
export const NEW_OBJECT = 'vbNew';
/** An element declared As New: `vbNewLater(Score)` makes it, `await ready(a[1])` initializes it. */
export const NEW_LATER = 'vbNewLater';
export const READY = 'ready';
/** `await vbAssign(range, 'Value', x)`: a store into a member that may wait. */
export const ASSIGN_MEMBER = 'vbAssign';
/** `await putRef(x, value)`: a store through a parameter that can stand for an object variable. */
export const PUT_REF = 'putRef';
/** `await ownCell(cell)`: an As New variable passed ByRef, once its object exists. */
export const OWN_CELL = 'ownCell';
/** The call depth of a procedure, kept while it waits. */
export const ENTER_CALL = 'enterCall';
export const LEAVE_CALL = 'leaveCall';

/** Functions that look at an object's default member and accept one without any. */
export const INSPECTS: ReadonlySet<string> = new Set([
	...['IsArray', 'IsDate', 'IsEmpty', 'IsError', 'IsNull', 'IsNumeric', 'VarType'],
]);

/**
 * Helpers that take an object as it is, or nothing that can be one: any other helper reads the
 * default member of an object among its arguments, as the operators and conversions do.
 */
export const KEEPS_OBJECTS: ReadonlySet<string> = new Set([
	...['ArrayOf', 'ArrayOfBaseOne', 'VbaArrayOf', 'Erase', 'LBound', 'UBound', 'ReDim'],
	...[
		'ReDimPreserve',
		'ReDimPreserveVariant',
		'lockedRef',
		'unlocked',
		'asByteArray',
		'asArray',
		'arrayRef',
		'copy',
		'copyArray',
		'copyArgument',
	],
	...[
		'newArray',
		'newFixedStringArray',
		'newObjectArray',
		'autoFields',
		'countedRecord',
		'redimmed',
		'redimmedLike',
	],
	...['isVbArray', 'paramArray', 'LSetRecord', 'asNumericVariant', 'nativeVariant'],
	...['variantResult', 'optionalValue', 'unwrapOptionalValue', 'fromValue', 'toValue'],
	...['setReference', 'basicLocal', 'fixedString', 'fixedStringRef', 'IsObject', 'IsMissing'],
	...['TypeName', 'ObjPtr', 'vbNotArray', 'fileNumber', 'declaredLength', 'vbIs'],
	...['vbTypeOfObject', 'vbTypeOfProject', 'vbTypeOfNamed', 'caseRangeMatches', 'Spc', 'Tab'],
	...[
		'autoNew',
		'predeclared',
		'defaultForm',
		'declared',
		'isTrappable',
		'notTranslated',
		'End',
		'Erl',
	],
	...[
		'loadedForms',
		'hookEvents',
		'watchEvents',
		'beginObjects',
		'escapeReference',
		'releaseLocals',
		'replaceLocal',
	],
	...['dateLit', 'numericLiteral', 'foldedDouble', 'namedArg', 'orderedArgs', 'lateRef'],
	'passedOn',
	...['machineState', 'nextCounter', 'popReturn', 'refMidItem', 'vbRequireObject'],
	...['vbReceiver', 'asObject', 'typedRef', 'convertedRef', 'lentRef'],
	...[
		'vbStoreArray',
		'ref',
		'refCopy',
		'refTo',
		'refItem',
		'refProp',
		'elementRef',
		'each',
		'eachOf',
	],
	...[
		'heldObject',
		'heldOperand',
		'slotRef',
		'failObjects',
		'moduleObjects',
		'ownObjects',
		'withSubject',
	],
	...[
		'objectRef',
		'objectRefCopy',
		'textRef',
		'nullText',
		'nullTextRef',
		'nullVariant',
		'basicRef',
		'copyRecord',
		'VarPtr',
		'AddressOf',
	],
	...['exactInteger', 'exactText', 'exactVariant', 'exactRecord', 'exactArray', 'exactCell'],
	...['fromExact', 'hostNumber', 'useExactNumbers'],
	...['configureHelpers', 'session', 'browserPlatform', 'exactLongLongResult'],
	...WAITING_ACCESS,
	...WAITING_CALLBACK,
	...WAITING_LIFETIME,
	...WAITING_FORMS,
	...WAITING_LIBRARY,
]);

/** Which arguments of a helper read a default member; every one when it is not listed. */
export function readsArgument(helper: string, i: number): boolean {
	switch (helper) {
		case 'IIf':
		case 'Choose':
		case 'StrPtr':
			return i === 0;
		case 'Switch':
			return i % 2 === 0;
		case 'CVar':
			return false;
		case 'MidSetRef':
		case 'MidBSetRef':
		case 'LSetRef':
		case 'RSetRef':
			return i > 0;
		case 'begin':
			return i > 2;
		default:
			return true;
	}
}

/** Helpers whose result may be an object with a default member to read. */
export const MAY_GIVE_OBJECT: ReadonlySet<string> = new Set([
	...['vbCall', 'vbMember', 'vbIndex', 'CallByName', 'CreateObject', 'GetObject', 'predeclared'],
	'newObject',
	...['defaultForm', 'IIf', 'Choose', 'Switch', 'CVar', 'vbRequireObject', 'withArrayRefs'],
	'hookEvents',
	...['vbReceiver', 'asObject', 'loadedForms', 'heldOperand'],
]);

/** Whether only asynchronous translations use a helper. */
export const isAwaited = (helper: string): boolean =>
	plainName(helper) !== undefined || helper === NEW_OBJECT || helper === NEW_LATER;
