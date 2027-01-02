// Hand-written TypeScript in terms of less TypeScript: classes without inheritance, static or
// `#private` members, generators, local classes and tagged templates, rewritten in the syntax tree
// before anything reads it. The writers then meet only what they have a VBA form for, and what a
// pass leaves alone is refused where it is written.
import type * as B from '@babel/types';
import { accessorObjects } from './accessor-objects';
import { accessorTypes } from './accessor-types';
import { arrayParameters } from './array-parameters';
import { arrowResults } from './arrow-results';
import { collectionResults } from './collection-results';
import { localClasses, localEnums, namedClasses } from './local-classes';
import { argumentsObjects } from './arguments-object';
import { errorDetails } from './error-details';
import { selfNames } from './self-names';
import { addedMembers } from './added-members';
import { assignedFields } from './assigned-fields';
import { asyncStreams } from './async-streams';
import { caught } from './caught';
import { classFiles } from './class-files';
import { classObjects } from './class-objects';
import { classValues } from './class-values';
import { shownClasses } from './shown-classes';
import { constructorValues } from './constructor-values';
import { CollectionClasses, type Collections } from './collections';
import { ConstantKeys } from './constant-keys';
import { loopVariables } from './loop-variables';
import { memberVariables } from './member-variables';
import { methodValues } from './method-values';
import { oldIdioms } from './old-idioms';
import { varScopes } from './var-scopes';
import { missingArguments } from './missing-arguments';
import { mixedIn } from './mixed-in';
import { mixins } from './mixins';
import { moduleFunctions } from './module-functions';
import { looseThis } from './loose-this';
import { moduleObjects } from './module-objects';
import { modulePatterns } from './module-patterns';
import { madeReceivers, plainCalls, plainTargets } from './calls';
import { Project, type HandFile } from './files';
import { caseNames } from './case-names';
import { constantCode } from './constant-code';
import { dateMethods } from './date-methods';
import { Decorators } from './decorators';
import { defaultParameters } from './default-parameters';
import { defaultPatterns } from './default-patterns';
import { FIELD } from './shared-lists/field';
import { sharedLists, type Unshown } from './shared-lists';
import { enumNames } from './enum-names';
import { enumObjects } from './enum-objects';
import { enumValues } from './enum-values';
import { ErrorObjects, type ErrorKinds } from './errors';
import { fewerParameters } from './fewer-parameters';
import { fetches } from './fetches';
import { formatters } from './formatters';
import { functionDetails } from './function-details';
import { inheritedStatics } from './inherited-statics';
import { functionConstants } from './function-constants';
import { hiddenNames } from './hidden-names';
import { importedConstants } from './imported-constants';
import { givenBases } from './given-bases';
import { globals } from './globals';
import { generators } from './generators';
import { basesOf, dropDeclarations, fieldsFirst, Inheritance, type Bases } from './inherit';
import { contextualLists } from './contextual-lists';
import { aliasInterfaces } from './alias-interfaces';
import { functionRecords } from './function-records';
import { recordMethods } from './record-methods';
import { fittingClasses } from './fitting';
import { implementedBases, interfaceBases } from './interface-bases';
import { OwnClass } from './own-class';
import { notNumbers } from './not-numbers';
import { ownNames } from './own-names';
import { promises } from './promises';
import { optionalClassMethods } from './optional-class-methods';
import { optionalItems } from './optional-items';
import { optionalMembers } from './optional-members';
import { optionalParameters } from './optional-parameters';
import { openClasses } from './open-classes';
import { openRecords } from './open-records';
import { ownThen } from './own-then';
import { plainCatches, plainHeads } from './plain-heads';
import { privateNames, sharedMembers } from './private-names';
import { firstItems } from './first-item';
import { lastItems } from './last-items';
import { libraryAliases } from './library-aliases';
import { libraryMethods, sameValues } from './library-methods';
import { libraryValues } from './library-values';
import { proxies } from './proxies';
import { madeClasses } from './made-classes';
import { namedExpressions } from './named-expressions';
import { matchForms, regexpForms, type RegexpForms } from './regexps';
import { restConstructors } from './rest-constructors';
import { restMethods } from './rest-methods';
import { returningConstructors } from './returning-constructors';
import { spreadAssigns } from './spread-assigns';
import { booleanResults } from './boolean-results';
import { storedDefaults } from './stored-defaults';
import { startCode } from './start-code';
import { forwardedArguments } from './forwarded-arguments';
import { Statics } from './statics';
import { symbols } from './symbols';
import { filledPlaces } from './filled-places';
import { stringTags } from './string-tags';
import { swaps } from './swaps';
import { tupleSpreads } from './tuple-spreads';
import { typedArrays } from './typed-arrays';
import { typeParameters } from './type-parameters';
import { objectCopies } from './object-copies';
import { copiedObjects } from './copied-objects';
import { libraryTypes } from './type-names';
import { emptyResults, voidValues } from './void-values';
import type { NameAllocator } from '../names-alloc';
import { openFields } from '../open-variables';

export { moduleName, type HandFile } from './files';
export type { CollectionKind, Collections, HeldCollection } from './collections';
export type { Bases } from './inherit';
export type { RegexpForms } from './regexps';

/** What the passes found out about the program. */
export interface Desugared {
	/** The classes others extend, each with those that extend it, by lower-case name. */
	readonly bases: Bases;
	/** The classes that extend Map, Set or Array, and hold one instead. */
	readonly collections: Collections;
	/** The class `Error` became, in a program that has errors as objects. */
	readonly errorClass: string | null;
	readonly errorKinds?: ErrorKinds;
	/** The class `SyntaxError` became, when the program has one: JSON.parse throws it. */
	readonly syntaxError?: string | null;
	readonly regexps: RegexpForms;
	/** The class that arrays with two names live in, when the program needs one. */
	readonly list?: string | null;
	/** Whether a function that is kept changes an array that something else holds too. */
	readonly changesLater?: boolean;
	/** What the program adds to plain errors, which others then lack. */
	readonly errorDetails?: ReadonlySet<string>;
	/** The files of plain JavaScript. */
	readonly untyped?: ReadonlySet<B.Program>;
}

export function desugar(
	files: readonly HandFile[],
	names: NameAllocator,
	least: RegexpForms = {},
	unshown: Unshown | 'none' | null = null,
): Desugared {
	if (!files.length)
		return { bases: new Map(), collections: new Map(), errorClass: null, regexps: {} };
	const project = new Project(files, names);
	oldIdioms(project);
	aliasInterfaces(project);
	booleanResults(project);
	defaultParameters(project);
	storedDefaults(project);
	spreadAssigns(project);
	varScopes(project);
	forwardedArguments(project);
	argumentsObjects(project);
	moduleFunctions(project);
	plainHeads(project);
	namedClasses(project);
	givenBases(project);
	namedExpressions(project);
	shownClasses(project);
	const hasMade = madeClasses(project);
	localEnums(project);
	selfNames(project);
	mixedIn(project);
	errorDetails(project);
	new ConstantKeys(project).nameSymbols();
	addedMembers(project);
	assignedFields(project);
	openFields(project.files);
	openClasses(project);
	returningConstructors(project);
	functionDetails(project);
	inheritedStatics(project);
	missingArguments(project);
	libraryAliases(project);
	collectionResults(project);
	optionalClassMethods(project);
	ownThen(project);
	objectCopies(project);
	moduleObjects(project);
	methodValues(project, looseThis(project));
	// (A method that is bound at the top of a file is made by a function of its own.)
	moduleFunctions(project);
	voidValues(project);
	emptyResults(project);
	mixins(project);
	asyncStreams(project);
	typedArrays(project);
	accessorTypes(project);
	openRecords(project);
	optionalItems(project);
	constructorValues(project, hasMade);
	classObjects(project, hasMade);
	stringTags(project);
	modulePatterns(project);
	memberVariables(project);
	startCode(project);
	hiddenNames(project);
	tupleSpreads(project);
	restMethods(project);
	functionRecords(project);
	recordMethods(project);
	contextualLists(project);
	const list = unshown === 'none' ? null : sharedLists(project, unshown);
	project.listClass = list;
	defaultPatterns(project);
	caseNames(project);
	typeParameters(project);
	libraryTypes(project);
	importedConstants(project);
	constantCode(project);
	enumValues(project);
	enumObjects(project);
	enumNames(project);
	globals(project);
	libraryValues(project);
	sameValues(project);
	notNumbers(project);
	libraryMethods(project);
	dateMethods(project);
	filledPlaces(project);
	swaps(project);
	lastItems(project);
	firstItems(project);
	new ConstantKeys(project).apply();
	symbols(project);
	proxies(project);
	formatters(project);
	const regexps = regexpForms(project, least);
	fetches(project);
	promises(project);
	arrowResults(project);
	functionConstants(project);
	arrayParameters(project);
	loopVariables(project);
	plainCalls(project);
	plainTargets(project);
	generators(project);
	matchForms(project, regexps);
	new Decorators(project).apply();
	accessorObjects(project);
	interfaceBases(project);
	localClasses(project);
	// (Objects with methods are classes by now.)
	restMethods(project);
	copiedObjects(project);
	plainCatches(project);
	const errors = new ErrorObjects(project);
	const errorClass = errors.apply();
	if (errorClass) caught(project, errorClass);
	const classes = project.classes();
	restConstructors(project, classes);
	const collections = new Map(new CollectionClasses(project, classes).apply());
	if (list) collections.set(list.toLowerCase(), { kind: 'Array', field: FIELD });
	const bases = basesOf(classes);
	for (const c of classes) privateNames(project, c);
	// (A static method is a function of the module, which sees no Private member.)
	for (const c of classes) sharedMembers(c);
	const statics = new Statics(project);
	statics.move(classes);
	fewerParameters(project, classes);
	new Inheritance(project, classes).flatten();
	new OwnClass(project, classes).apply();
	statics.again();
	classValues(project, classes);
	fittingClasses(project, classes);
	implementedBases(project, classes);
	optionalParameters(project, classes);
	optionalMembers(project, classes);
	for (const c of classes) {
		dropDeclarations(c);
		sharedMembers(c);
		ownNames(project, c);
		fieldsFirst(c);
	}
	madeReceivers(project);
	classFiles(project);
	const { syntaxError, thrownByItself: errorKinds } = errors;
	const { changesLater, errorDetails: details } = project;
	return {
		bases,
		collections,
		errorClass,
		errorKinds,
		syntaxError,
		regexps,
		list,
		changesLater,
		errorDetails: details,
		untyped: new Set(files.filter((f) => f.untyped).map((f) => f.program)),
	};
}
