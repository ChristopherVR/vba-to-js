// The characters of a Unicode property (`\p{Lu}`) or of a class with sets in it (the v flag), as
// the ranges the support module's `PatternRanges` gives. They come from the regular expressions of
// the JavaScript engine that runs the translator, so they are the ones the TypeScript has there.
import { P, type SupportProcedure } from '../support-procedure';

const known = new Map<string, string | null>();

/**
 * The ranges of what a class matches, each as the characters left out before it and the characters
 * after its first, in hexadecimal; null when the engine does not read the class.
 */
export function rangesOf(source: string, flags: 'u' | 'v'): string | null {
	const key = `${flags}/${source}`;
	const found = known.get(key);
	if (found !== undefined) return found;
	let test: RegExp | null = null;
	try {
		test = new RegExp(`^${source}$`, flags);
	} catch {
		// Not a class of this engine.
	}
	let text: string | null = null;
	if (test) {
		const out: string[] = [];
		let next = 0;
		let start = -1;
		for (let c = 0; c <= 0x110000; c++) {
			const has = c < 0x110000 && test.test(String.fromCodePoint(c));
			if (has && start < 0) start = c;
			if (!has && start >= 0) {
				out.push((start - next).toString(16), (c - 1 - start).toString(16));
				next = c;
				start = -1;
			}
		}
		text = out.join(' ').toUpperCase();
	}
	known.set(key, text);
	return text;
}

/** `PatternRanges` for the properties a program uses, by name. */
export function rangesProcedure(properties: ReadonlyMap<string, string>): SupportProcedure {
	const lines: string[] = [];
	for (const [name, ranges] of properties) {
		lines.push(`\t\tCase "${name}"`);
		for (const [part] of ranges.matchAll(/.{1,800}(?: |$)/g))
			lines.push(`\t\t\ttext = text & "${part}"`);
	}
	return P(
		['PatternBad'],
		`' The characters of the Unicode properties the patterns of the program use, as pairs of numbers:
' how many characters are left out, and how many follow the first one taken.
Public Function PatternRanges(ByVal name As String) As Variant
	Dim text As String, parts As Variant, out() As Variant, i As Long, c As Long
	Select Case name
${lines.join('\n')}
		Case Else
			PatternBad "\\p{" & name & "}", "a property can only be read in a pattern that is written out"
	End Select
	parts = Split(Trim$(text), " ")
	PatternRanges = Array()
	If UBound(parts) < 0 Then Exit Function
	ReDim out(0 To UBound(parts))
	For i = 0 To UBound(parts) - 1 Step 2
		c = c + Val("&H" & parts(i) & "&")
		out(i) = c
		c = c + Val("&H" & parts(i + 1) & "&")
		out(i + 1) = c
		c = c + 1
	Next
	PatternRanges = out
End Function`,
	);
}
