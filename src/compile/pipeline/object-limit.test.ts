import { describe, expect, it } from 'vitest';
import { compileProgram } from '../index';

const run = async (body: string, maxObjects: number, terminate = '') => {
	const lines: string[] = [];
	const program = compileProgram({
		modules: [
			{ name: 'M', kind: 'standard', source: `Sub Main()\n${body}\nEnd Sub` },
			{ name: 'K', kind: 'class', source: `Public Other As K\n${terminate}` },
		],
		maxObjects,
		session: { debug: { print: (line) => void lines.push(line.trim()) } },
	});
	const first = await program.run('Main');
	const second = await program.run('Main');
	program.dispose();
	return { lines, errors: [first, second].map((r) => r.error?.number ?? 0) };
};

const CHAIN =
	'Dim i, k As K, n As K\nFor i = 1 To 5\nSet n = New K: Set n.Other = k: Set k = n\nNext';
const LOOSE = 'Dim i, k As K\nFor i = 1 To 50\nSet k = New K: Set k = Nothing\nNext';
const TERMINATE = 'Private Sub Class_Terminate()\nEnd Sub';

describe('maxObjects', () => {
	it('ends a run that makes more objects, and counts each run alone', async () => {
		expect((await run(CHAIN, 4)).errors).toEqual([7, 7]);
		expect((await run(CHAIN, 5)).errors).toEqual([0, 0]);
	});

	it('is an error the program can handle', async () => {
		const body = `On Error Resume Next\n${CHAIN}\nDebug.Print Err.Number`;
		expect((await run(body, 4)).lines).toEqual(['7', '7']);
	});

	it('does not count terminated objects where the project counts references', async () => {
		expect((await run(LOOSE, 4, TERMINATE)).errors).toEqual([0, 0]);
		expect((await run(LOOSE, 4)).errors).toEqual([7, 7]);
	});

	it('takes a whole number', () => {
		expect(() => compileProgram({ modules: [], maxObjects: -1 })).toThrow(RangeError);
	});
});
