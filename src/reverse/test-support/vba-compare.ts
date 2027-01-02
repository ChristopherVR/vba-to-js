// Test helper: how close a round-tripped VBA module (VBA to TypeScript to VBA) is to the original.
// - `exact`: the same tokens, ignoring whitespace, blank lines, line continuations and the casing
//   of keywords and names (VBA ignores all of these), with the same comments.
// - `equivalent`: the same program after normalising spellings VBA treats alike: a one-line `If`
//   and a block `If`, `Dim a, b` and two `Dim`s, `Call F(x)` and `F x`, `Next i` and `Next`,
//   a loop on one line and over several, `While ... Wend` and `Do While ... Loop`, `Select Case x` and an `If` chain on `x`, a `With`
//   on a variable and the variable written out, `Me.x` and `x`, an implicit and an explicit
//   `Public`/`Private`/`Variant`, a variable used without a declaration and its `Dim`, `VBA.Err` and `Err`, ByVal and ByRef for a parameter the procedure never assigns,
//   an `Exit Sub` where the procedure ends anyway, redundant parentheses, literal spellings.
// - `different`: anything else.
import { canonical } from './vba-normaliser';
import { comments, tokens, withoutName } from './vba-tokens';

export { canonical };

export type Closeness = 'exact' | 'equivalent' | 'different';

/** How close `roundTripped` is to `original`. */
export function closeness(originalSource: string, roundTrippedSource: string): Closeness {
	const original = withoutName(originalSource);
	const roundTripped = withoutName(roundTrippedSource);
	const sameComments =
		JSON.stringify(comments(original)) === JSON.stringify(comments(roundTripped));
	if (sameComments && JSON.stringify(tokens(original)) === JSON.stringify(tokens(roundTripped)))
		return 'exact';
	return sameComments && canonical(original) === canonical(roundTripped)
		? 'equivalent'
		: 'different';
}
