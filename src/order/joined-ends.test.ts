// Which statements leave a loop when they fail under Resume Next, and how many.
import { expect, it } from 'vitest';
import { bindProgram } from 'vba-interpreter/semantic';
import { joinedEnds } from './joined-ends';

function leaving(body: string): string[] {
	const source = `Sub Main()\nOn Error Resume Next\n${body}\nEnd Sub`;
	const bound = bindProgram([{ name: 'M', kind: 'standard', source }]);
	return [...joinedEnds(bound, () => source)].map(
		([s, n]) => `${source.slice(s.span.start.offset, s.span.end.offset)} ${n}`,
	);
}

it.each([
	['For i = 1 To 3: s = i: n = 1: Next', ['n = 1 1']],
	['Do: n = 1: Loop While n < 0', ['n = 1 1']],
	['While n < 3: n = 1: Wend: x = 1', ['n = 1 1']],
	['For i = 1 To _\n3: n = 1: _\nNext', ['n = 1 1']],
	['For i = 1 To 3: Do: n = 1: Loop: Next', ['Do: n = 1: Loop 1', 'n = 1 2']],
	['For i = 1 To 3\nDo: n = 1: Loop: Next', ['n = 1 1']],
])('leaves a loop on one line: %s', (body, expected) => {
	expect(leaving(body)).toEqual(expected);
});

it.each([
	'For i = 1 To 3\nn = 1: Next',
	'For i = 1 To 3: n = 1\nNext',
	"For i = 1 To 3: n = 1 ' note\nNext",
	'For i = 1 To 3: n = 1: : Next',
	'For i = 1 To 3: With c: n = 1: End With: Next',
	'For i = 1 To 3: Next',
])('goes on with the next turn: %s', (body) => {
	expect(leaving(body)).toEqual([]);
});
