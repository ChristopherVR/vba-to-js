// Comments of the VBA source as statements and text of the TypeScript output.
import type { Statement } from 'vba-interpreter/lang';
import type { SourceComment } from '../front/comments';
import type { Stmt } from '../ts/ast';
import { at } from './context';

/** Both apostrophes and Rem introduce ordinary comments. Escape a leading
 * pragma so the reverse translator keeps it as comment text. */
export const commentText = (c: SourceComment): string =>
	!c.verbatim && /^ ?@vba\b/i.test(c.text) ? `  ${c.text}` : c.text;

export const commentStmt = (c: SourceComment): Stmt => ({
	kind: 'comment',
	text: commentText(c),
	at: at(c.span),
});

/** What a block statement is written as, whose header can have a comment. */
export const BLOCKS: Readonly<Partial<Record<Statement['kind'], readonly Stmt['kind'][]>>> = {
	For: ['for'],
	ForEach: ['forOf'],
	DoLoop: ['while', 'doWhile', 'for'],
	While: ['while', 'for'],
	With: ['block'],
	SelectCase: ['switch'],
};
