// What `console.log` prints of an object of a class: its name and its fields. `ShowFields` of the
// support module reads them; a private field can only be read by the class itself in VBA, so a class
// that has one gets a function that gives its fields, once every module is written (`addShownFields`).
import type * as B from '@babel/types';
import { vbaMember } from '../../bridge/names';
import type { ModuleContext } from '../context';
import type { GeneratedModules } from '../generated';
import type { ReversedModule } from '../options';
import { isGetter, type ClassOrigin } from '../desugar/class-origin';
import { vbaIdentifier } from '../own-names';
import type { PlannedProcedure } from '../output';
import type { ProgramInfo } from '../program-info';
import { membersWithPrivate } from '../support-members';
import { fieldsWithGetters } from '../support-order';
import { P, type SupportProcedure } from '../support-procedure';
import { stringOut } from '../syntax';
import { provideAsked, provideMethods } from './asked-methods';
import { fieldsOf, type Field } from './class-fields';

/** Makes `ShowFields` know the classes of the program. */
export function classFields({ program, generated }: ModuleContext): void {
	if (generated.shownFields !== null) return;
	const classes = classesOf(program);
	generated.shownFields = generated.names.fresh('ShownFields');
	if (!classes.length) return;
	generated.support.call('NewObject');
	if (classes.some((c) => c.loose.size)) generated.support.call('OrUndefined');
	if (classes.some(hasAdded)) generated.support.call('GivenOnly');
	if (classes.some((c) => c.origin.others)) generated.support.call('WithOthers');
	if (classes.some((c) => c.origin.ofLiteral?.some(isGetter)))
		generated.support.provide('FieldsOf', fieldsWithGetters);
	generated.support.provide('ShowFields', () => showFields(classes, generated.shownFields ?? ''));
}

/**
 * A value of no known type with its keys, as VBA text: an object of a class is read as its fields.
 * `isCopied`: another object gets them, and its functions too.
 */
export function listable(ctx: ModuleContext, value: string, isCopied = false): string {
	const classes = classesOf(ctx.program);
	if (!classes.some((c) => c.origin.ofProgram ?? c.origin.ofLiteral)) return value;
	classFields(ctx);
	ctx.generated.support.replace(membersWithPrivate());
	const acts = (c: Shown): boolean =>
		!!c.origin.ofLiteral?.some((p) => p.says?.startsWith('[Function'));
	if (isCopied && classes.some(acts)) {
		provideAsked({ ctx });
		provideMethods({ ctx });
		return `${ctx.generated.support.call('CopiedFields')}(${value})`;
	}
	return `${ctx.generated.support.call('FieldsOfAny')}(${value})`;
}

interface Shown {
	readonly name: string;
	readonly declaration: B.ClassDeclaration;
	readonly origin: ClassOrigin;
	readonly fields: readonly Field[];
	/** Fields for an object that TypeScript has as undefined where VBA has Nothing. */
	readonly loose: ReadonlySet<string>;
}

function classesOf(program: ProgramInfo): Shown[] {
	return program.files.flatMap(({ name, kind, handwritten, cls }) => {
		const declaration = kind === 'class' && handwritten ? program.classDeclaration(name) : null;
		if (!declaration) return [];
		const fields = fieldsOf(declaration);
		const isLoose = (f: string): boolean => !!cls?.members.get(f.toLowerCase())?.type?.undef;
		const loose = new Set(fields.map((f) => f.name).filter(isLoose));
		return [{ name, declaration, origin: declaration.body, fields, loose }];
	});
}

const addedNames = (c: Shown): string[] =>
	c.fields.flatMap((f) => (f.added ? [stringOut(f.name).text] : []));

const hasAdded = (c: Shown): boolean => c.fields.some((f) => f.added);

/** The object that lists the fields, with those that the class does not have. */
function listed(c: Shown, pairsOf: string, support = '', on = ''): string {
	const own = ownFields(c, pairsOf, support);
	const { others } = c.origin;
	if (!others) return own;
	const later = addedNames(c).map((name) => `, ${name}`);
	return `${support}WithOthers(${own}, ${on}${vbaIdentifier(others)}${later.join('')})`;
}

/** Those of the class, without those that only other objects got. */
function ownFields(c: Shown, pairsOf: string, support: string): string {
	const all = `${support}NewObject(${pairsOf})`;
	if (!hasAdded(c)) return all;
	return `${support}GivenOnly(${[all, ...addedNames(c)].join(', ')})`;
}

/** The fields, and the functions of an object literal, as arguments of `NewObject`. */
function pairs(
	{ fields, origin, loose }: Shown,
	read: (name: string) => string,
	tabs: string,
	support = '',
): string {
	const of = (f: string): string => (loose.has(f) ? `${support}OrUndefined(${read(f)})` : read(f));
	const parts = origin.ofLiteral ?? fields.map((f) => ({ name: f.name, says: null }));
	const items = parts.map(
		({ name, says }) =>
			`${stringOut(name).text}, ${says === null ? of(name) : `vbNullChar & ${stringOut(says).text}`}`,
	);
	const lines: string[] = [];
	for (let i = 0; i < items.length; i += 4) lines.push(items.slice(i, i + 4).join(', '));
	return lines.join(`, _\n${tabs}`);
}

/** Whether the class itself has to give its fields. */
const isHidden = (c: Shown): boolean =>
	!!c.origin.ofProgram && !c.origin.ofError && c.fields.some((f) => f.hidden);

/** What a generator gives for each value: `{ value: 1, done: false }`. */
const isStep = (c: Shown): boolean =>
	!c.origin.ofProgram && c.fields.map((f) => f.name).join() === 'value,done';

/** The name in TypeScript of a class that has another in VBA. */
const labelled = ({ origin }: Shown): string[] =>
	origin.named === undefined ? [] : [`\t\t\tlabel = ${stringOut(origin.named || 'Object').text}`];

function showFields(classes: readonly Shown[], hidden: string): SupportProcedure {
	const made: string[] = [];
	const errors: string[] = [];
	const cases = classes.flatMap((c) => {
		const name = stringOut(vbaIdentifier(c.name)).text;
		if (c.origin.ofError) {
			errors.push(name);
			return [];
		}
		const isObject = !!c.origin.ofLiteral || isStep(c);
		if (!c.origin.ofProgram && !isObject) {
			made.push(name);
			return [];
		}
		return [
			`\t\tCase ${name}`,
			...(isObject ? ['\t\t\tlabel = "Object"'] : labelled(c)),
			isHidden(c)
				? `\t\t\tSet ShowFields = value.${hidden}()`
				: `\t\t\tSet ShowFields = ${listed(
						c,
						pairs(c, (f) => `value.${vbaMember(f)}`, '\t\t\t\t'),
						'',
						'value.',
					)}`,
		];
	});
	if (errors.length) cases.push(`\t\tCase ${errors.join(', ')}`, '\t\t\tlabel = "Error"');
	if (made.length)
		cases.push(
			`\t\tCase ${made.join(', ')}`,
			'\t\t\tlabel = "Object [Generator]"',
			'\t\t\tSet ShowFields = NewObject()',
		);
	return P(
		[
			'NewObject',
			...(classes.some((c) => c.loose.size) ? ['OrUndefined'] : []),
			...(classes.some(hasAdded) ? ['GivenOnly'] : []),
			...(classes.some((c) => c.origin.others) ? ['WithOthers'] : []),
		],
		`' The fields of an object of a class of the program, or Nothing for another object.
Private Function ShowFields(ByVal value As Object, ByRef label As String) As Object
	label = TypeName(value)
	Select Case label
${cases.join('\n')}
	End Select
End Function`,
	);
}

/** Adds the function that gives the fields to each class with private ones, where they are printed. */
export function addShownFields(
	modules: ReversedModule[],
	program: ProgramInfo,
	generated: GeneratedModules,
	planned: Map<string, readonly PlannedProcedure[]>,
	options: { readonly newline: string; readonly indent: string },
): void {
	const { shownFields: name, support } = generated;
	if (name === null) return;
	for (const c of classesOf(program)) {
		const at = modules.findIndex((m) => m.name === c.name);
		const module = modules[at];
		if (!module || !isHidden(c)) continue;
		const lines = [
			"' What console.log prints of the object.",
			`Public Function ${name}() As Object`,
			`\tSet ${name} = ${listed(
				c,
				pairs(c, vbaIdentifier, '\t\t', `${support.name}.`),
				`${support.name}.`,
			)}`,
			'End Function',
		];
		const text = lines
			.join('\n')
			.replace(/^\t+/gm, (t) => options.indent.repeat(t.length))
			.replaceAll('\n', options.newline);
		modules[at] = { ...module, code: module.code + text + options.newline };
		planned.set(c.name, [
			...(planned.get(c.name) ?? []),
			{ name, kind: 'Function', scope: 'Public' },
		]);
	}
}
