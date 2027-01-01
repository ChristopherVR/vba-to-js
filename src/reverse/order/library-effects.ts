// What TypeScript's library does, by name: which functions and methods only read, and which change
// the array, Map, Set, date or iterator they are called on.

const words = (s: string): ReadonlySet<string> => new Set(s.split(/\s+/).filter(Boolean));

export const PURE_GLOBALS = words(`
	parseInt parseFloat Number String Boolean isNaN isFinite Symbol BigInt Array Object Date RegExp Error
	encodeURIComponent decodeURIComponent encodeURI decodeURI structuredClone btoa atob`);

/** Procedures of the support module that a desugaring pass calls and that only read. */
export const PURE_SUPPORT = /^ support (?:Symbol\w+|New\w*Error|IsPromise|Reflect(?:Get|Has)\w*)$/;

/** Classes whose constructors only read what they are given. */
export const PURE_OBJECTS = words(`
	Map Set WeakMap WeakSet Array Object Date RegExp Error TypeError RangeError SyntaxError EvalError
	ReferenceError URIError AggregateError WeakRef`);

/** Methods that change what they are called on. */
export const CHANGES =
	/^(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear|next|exec|test|set[A-Z]\w*)$/;

export const PURE_METHODS = words(`
	join slice concat indexOf lastIndexOf includes at toString toLocaleString valueOf flat flatMap map filter
	reduce reduceRight forEach some every find findIndex findLast findLastIndex keys values entries with
	toReversed toSorted toSpliced get has
	charAt charCodeAt codePointAt endsWith startsWith padStart padEnd repeat replace replaceAll search split
	match matchAll substring substr toUpperCase toLowerCase toLocaleUpperCase toLocaleLowerCase trim trimStart
	trimEnd localeCompare normalize isWellFormed toWellFormed
	toFixed toPrecision toExponential hasOwnProperty isPrototypeOf propertyIsEnumerable
	getTime getFullYear getMonth getDate getDay getHours getMinutes getSeconds getMilliseconds
	getUTCFullYear getUTCMonth getUTCDate getUTCDay getUTCHours getUTCMinutes getUTCSeconds
	getUTCMilliseconds getTimezoneOffset toISOString toJSON toDateString toTimeString toLocaleDateString
	toLocaleTimeString toUTCString format formatToParts`);
