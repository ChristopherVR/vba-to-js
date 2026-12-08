// Calls of VBA library functions (`Len`, `Format`, `Mid$`): the helper of the same name with the
// written arguments, the `Text` form under Option Compare Text, and a diagnostic for a function
// the helpers do not provide.
import type { Argument, CallOrIndex, CallStatement, Span } from 'vba-interpreter/lang';
import { LIBRARY_FUNCTIONS, type CallSite } from 'vba-interpreter/semantic';
import { libraryTsName } from '../bridge/names';
import { isHelper } from '../standalone/helpers';
import { call, member, str, type Expr } from '../ts/ast';
import type { ArgumentTranslator } from './arguments';
import type { ExpressionTranslator } from './expressions';

export class LibraryCalls {
	constructor(
		private readonly x: ExpressionTranslator,
		private readonly args: ArgumentTranslator,
	) {}

	/** A library function used as a value, without arguments (`Now`, `Timer`). */
	value(name: string, node: { readonly span: Span }): Expr {
		return this.unavailable(name, node) ?? call(this.x.helper(libraryTsName(name)), []);
	}

	/** A library call: the written arguments, or the matched ones when some are named. */
	call(
		name: string,
		site: CallSite,
		written: readonly Argument[],
		node: CallOrIndex | CallStatement,
	): Expr {
		const missing = this.unavailable(name, node);
		if (missing) return missing;
		if (name === 'Array') {
			const target = node.kind === 'CallOrIndex' ? node.target : node.callee;
			const helper =
				target.kind === 'MemberAccess'
					? 'VbaArrayOf'
					: this.x.ctx.module.options.base === 1
						? 'ArrayOfBaseOne'
						: 'ArrayOf';
			return call(this.x.helper(helper), this.args.written(written));
		}
		const args = written.some((a) => a.name !== null)
			? this.args.libraryPositional(site)
			: this.args.written(written);
		const entry = LIBRARY_FUNCTIONS.find((f) => f.name === name);
		if (this.x.ctx.compareText && entry?.convention === 'compare') {
			return call(member(this.x.helper('Text'), libraryTsName(name)), args);
		}
		return call(this.x.helper(libraryTsName(name)), args);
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
