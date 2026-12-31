// Calls of VBA library functions (`Len`, `Format`, `Mid$`): the helper of the same name with the
// written arguments, the `Text` form under Option Compare Text, and a diagnostic for a function
// the helpers do not provide.
import { declaredLength } from '../order/declared-length';
import type { Argument, CallOrIndex, CallStatement, Expression, Span } from 'vba-interpreter/lang';
import { BASIC_FUNCTIONS, type Invocation, type LibraryFunction } from 'vba-interpreter/semantic';
import { libraryTsName } from '../bridge/names';
import { isHelper } from '../standalone/helpers';
import { call, lit, member, str, type Expr } from '../ts/ast';
import { addressCall } from './addresses';
import type { ArgumentTranslator } from './arguments';
import type { ExpressionTranslator } from './expressions';
import { recordLayout } from './files';
import { wideNumber } from './wide';

// These procedures test, format or return the numeric subtype of their arguments.
const VARIANT_ARGUMENTS = new Set([
	'TypeName',
	'VarType',
	'CVar',
	'CStr',
	'Str',
	'Str$',
	'Hex',
	'Hex$',
	'Oct',
	'Oct$',
	'Abs',
	'Fix',
	'Int',
	'Round',
	'IIf',
	'Choose',
	'Switch',
]);

/** Functions that read a number as a number, whichever its type: a Single needs no mark. */
const NUMERIC_ARGUMENTS = new Set([
	...['Atn', 'Cos', 'Exp', 'Log', 'Sgn', 'Sin', 'Sqr', 'Tan', 'QBColor', 'RGB', 'Rnd', 'Randomize'],
	...[
		'CBool',
		'CByte',
		'CDate',
		'CInt',
		'CLng',
		'CLngLng',
		'CLngPtr',
		'CSng',
		'Chr',
		'Chr$',
		'ChrW',
	],
	...['DateSerial', 'TimeSerial', 'Month', 'MonthName', 'Weekday', 'WeekdayName', 'Error'],
]);

function declaredLengthQualifier(target: Expression): string {
	if (target.kind !== 'MemberAccess') return '';
	const owner = target.object;
	if (owner?.kind === 'MemberAccess') return 'VBA.Strings.';
	if (owner?.kind === 'Name' && owner.name.name.toLowerCase() === 'strings') return 'Strings.';
	return 'VBA.';
}

/** Which argument positions may be omitted, where a Variant holding Empty is still an argument. */
function optionalArguments(entry: LibraryFunction, count: number): (i: number) => boolean {
	if (entry.paramArray) return () => false;
	if (!entry.leadingOptional) return (i) => i >= entry.required;
	return (i) => count > entry.required && (i === 0 || i > entry.required);
}

export class LibraryCalls {
	constructor(
		private readonly x: ExpressionTranslator,
		private readonly args: ArgumentTranslator,
	) {}

	/** A library function used as a value, without arguments (`Now`, `Timer`). */
	value(name: string, node: { readonly span: Span }): Expr {
		const frame = name === 'Erl' && this.x.proc?.jumps?.errorFrame;
		return (
			this.unavailable(name, node) ?? call(this.x.helper(libraryTsName(name)), frame ? [frame] : [])
		);
	}

	/** A library call: the written arguments, or the matched ones when some are named. */
	call(
		invocation: Extract<Invocation, { kind: 'library' }>,
		written: readonly Argument[],
		node: CallOrIndex | CallStatement,
		variant = false,
	): Expr {
		const { entry, site } = invocation;
		const { name } = entry;
		const basic = BASIC_FUNCTIONS.includes(entry);
		// `VBA.Width 1, 5` is the statement `Width #1, 5`.
		if (entry.runtime === 'fileWidth')
			return call(member(this.x.helper('VbaFiles'), 'Width'), this.args.written(written));
		const missing = this.unavailable(basic ? 'Basic' : name, node);
		if (missing) return missing;
		if (name === 'Erl') return this.value(name, node);
		const address = addressCall(this.x, name, site.params[0]?.expression, node);
		if (address) return address;
		const target = node.kind === 'CallOrIndex' ? node.target : node.callee;
		const operand = site.params[0]?.expression;
		const { bound, module } = this.x.ctx;
		const size = module.basic ? undefined : declaredLength(bound, name, operand);
		if (operand && !size && (name === 'Len' || name === 'LenB')) {
			const layout = recordLayout(this.x, this.x.typeOf(operand));
			if (layout)
				return call(member(this.x.helper('VbaFiles'), name), [this.x.expr(operand), layout]);
		}
		const typedLength = module.basic ? invocation.typedLength : size?.vt;
		if (typedLength !== undefined && operand) {
			// VBA only asks for the declared size. Keep the source operand for reverse translation
			// without evaluating the variable or parameter.
			const spelling = declaredLengthQualifier(target) + name;
			return call(this.x.helper('declaredLength'), [
				str(spelling),
				lit(String(typedLength)),
				{ kind: 'arrow', params: [], body: this.x.expr(operand) },
				...(typedLength === 36 || typedLength === 8 ? [lit(String(size?.bytes))] : []),
			]);
		}
		if (name === 'Array') {
			const helper =
				target.kind === 'MemberAccess'
					? 'VbaArrayOf'
					: this.x.ctx.module.options.base === 1
						? 'ArrayOfBaseOne'
						: 'ArrayOf';
			// An element left out is the value IsMissing tests for.
			const items = written.flatMap((a) =>
				a.value ? this.args.written([a], 'variant') : [this.x.helper('Missing')],
			);
			return call(this.x.helper(helper), items);
		}
		const form =
			VARIANT_ARGUMENTS.has(name) || name === 'CDbl'
				? 'variant'
				: NUMERIC_ARGUMENTS.has(name)
					? 'native'
					: 'text';
		const optional = optionalArguments(entry, written.length);
		const args = written.some((a) => a.name !== null)
			? this.args.forLibrary(site, entry.params, written, form, optional)
			: this.args.written(written, form, optional);
		if (name === 'CallByName')
			for (let i = 3; i < args.length; i++) {
				const value = written[i]?.value;
				const lent =
					this.args.mayBeMissing(value) ||
					this.x.ctx.facts.late.refs.has(written[i]!) || value?.kind === 'Paren'
						? this.args.late([written[i]!], undefined, true)[0]
						: undefined;
				args[i] = lent ?? (value ? this.args.kept(args[i]!, value) : this.x.helper('Missing'));
			}
		if (basic) {
			const helper =
				variant && name === 'InStr'
					? 'BasicVariant'
					: this.x.ctx.compareText && entry.convention === 'compare'
						? 'BasicText'
						: 'Basic';
			return call(member(this.x.helper(helper), name), args);
		}
		// In plain Basic the qualifier distinguishes the Office library from
		// a module-local default or a different meaning of Compare.
		if (
			target.kind === 'MemberAccess' &&
			['InStr', 'Replace', 'StrComp', 'DateSerial'].includes(name)
		) {
			const group = name === 'DateSerial' ? 'DateTime' : 'Strings';
			const owner = target.object;
			const grouped =
				owner?.kind === 'MemberAccess' ||
				(owner?.kind === 'Name' && owner.name.name.toLowerCase() === group.toLowerCase());
			const library = this.x.helper(
				this.x.ctx.compareText && group === 'Strings' ? 'VBAText' : 'VBA',
			);
			return call(member(grouped ? member(library, group) : library, name), args);
		}
		const exact =
			operand &&
			wideNumber(this.x.typeOf(operand)) &&
			['Abs', 'Int', 'Fix', 'Round', 'CVar'].includes(name);
		if (
			target.kind === 'MemberAccess' &&
			['Abs', 'Int', 'Fix', 'RGB', 'CCur', 'CDbl'].includes(name)
		) {
			// The qualification forces the argument to round before the library call.
			const vba = this.x.helper(variant || exact ? 'VariantVBA' : 'VBA');
			const group = name === 'RGB' ? 'Information' : name === 'Abs' ? 'Math' : 'Conversion';
			const owner = target.object;
			const grouped =
				owner?.kind === 'MemberAccess' ||
				(owner?.kind === 'Name' && owner.name.name.toLowerCase() === group.toLowerCase());
			return call(member(grouped ? member(vba, group) : vba, name), args);
		}
		if (variant || exact || ['CCur', 'CLngLng', 'CLngPtr', 'CDec'].includes(name))
			return call(member(this.x.helper('VariantMath'), name), args);
		if (name === 'CDate' && invocation.typedArgument)
			return call(this.x.helper('typedCDate'), args);
		if (this.x.ctx.compareText && entry.convention === 'compare') {
			return call(member(this.x.helper('Text'), libraryTsName(name)), args);
		}
		return this.args.withLocks(
			written.map((a) => a.value),
			call(this.x.helper(libraryTsName(name)), args),
		);
	}

	/**
	 * For a library function the helpers do not have (`Dir`, `CurDir`: the file system belongs to
	 * the platform the program runs on), an error diagnostic and a call that raises error 445.
	 */
	private unavailable(name: string, node: { readonly span: Span }): Expr | null {
		if (isHelper(libraryTsName(name))) return null;
		this.x.ctx.bag.error(
			'unsupported',
			`${name} has no translation: the helpers do not provide it; the output raises error 445 there`,
			node.span,
		);
		return call(this.x.helper('notTranslated'), [str(this.x.sourceText(node).trim())]);
	}
}
