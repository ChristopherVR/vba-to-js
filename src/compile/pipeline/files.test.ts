// File statements of compiled programs over a platform: the statements read and write the
// platform's file system as the interpreter does, a run's open files are written back when it
// ends, `End` closes them, a host's call into a program object writes back too, a disposed
// program runs no more, and a file system from another copy of the runtime keeps its VBA error
// numbers.
import { DEFAULT_EXEC_LIMITS, VbaCallbackFailure } from 'vba-interpreter/exec';
import { browserPlatform, MemoryFileSystem } from 'vba-interpreter/browser';
import { VbaAbort, type VbaFileSystem, type VbaObject } from 'vba-interpreter/runtime';
import { describe, expect, it } from 'vitest';
import { RuntimeServices } from '../rt/runtime';
import { compileProgram } from './compile';

const text = (fs: MemoryFileSystem, path: string): string =>
	new TextDecoder('latin1').decode(fs.read(fs.parse(path)));

/** A program over a fresh memory file system, printing to `output`. */
function program(source: string, files: VbaFileSystem = new MemoryFileSystem()) {
	const output: string[] = [];
	const p = compileProgram({
		modules: [{ name: 'Module1', kind: 'standard', source }],
		session: {
			debug: { print: (line: string) => output.push(line) } as never,
			platform: browserPlatform({ files }),
		},
	});
	return { p, output };
}

describe('file statements', () => {
	it('write, read and position files as VBA does', async () => {
		const fs = new MemoryFileSystem();
		const src = `Sub Main()
Dim a As String, n As Long, line As String, i As Integer, s As String * 3
Open "t.txt" For Output As #1
Write #1, "x,y", 42
Print #1, "end"; Tab(6); 1
Close #1
Open "t.txt" For Input As #1
Input #1, a, n
Line Input #1, line
Close #1
Debug.Print a; "|"; n; "|"; line
Open "b.bin" For Binary As #2
Put #2, , CInt(258)
Put #2, , "abc"
Get #2, 1, i
Seek #2, 3
Get #2, , s
Debug.Print i; s; LOF(2); Loc(2)
Close #2
End Sub`;
		const { p, output } = program(src, fs);
		const r = await p.run('Main');
		expect(r.ok).toBe(true);
		expect(output).toEqual(['x,y| 42 |end   1 ', ' 258 abc 5  5 ']);
		expect(text(fs, 't.txt')).toBe('"x,y",42\r\nend   1 \r\n');
	});

	it('fills ByRef parameters with Input # and Get', async () => {
		const fs = new MemoryFileSystem({ files: { 'in.txt': '7,"seven"\r\n' } });
		const src = `Sub Fill(ByRef n As Long, ByRef s As String)
Open "in.txt" For Input As #1
Input #1, n, s
Close #1
End Sub
Sub Main()
Dim n As Long, s As String
Fill n, s
Debug.Print n; s
End Sub`;
		const { p, output } = program(src, fs);
		expect((await p.run('Main')).ok).toBe(true);
		expect(output).toEqual([' 7 seven']);
	});

	it('writes back the files a run leaves open, and End closes them', async () => {
		const fs = new MemoryFileSystem();
		const src = `Sub Leave()
Open "a.txt" For Output As #1
Print #1, "one"
End Sub
Sub More()
Print #1, "two"
End
End Sub
Sub Again()
Open "a.txt" For Append As #1
Print #1, "three"
Close
End Sub`;
		const { p } = program(src, fs);
		expect((await p.run('Leave')).ok).toBe(true);
		expect(text(fs, 'a.txt')).toBe('one\r\n');
		const ended = await p.run('More');
		expect(ended.status).toBe('end');
		expect(text(fs, 'a.txt')).toBe('one\r\ntwo\r\n');
		// End closed file 1, so it opens again.
		expect((await p.run('Again')).ok).toBe(true);
		expect(text(fs, 'a.txt')).toBe('one\r\ntwo\r\nthree\r\n');
	});

	it('closes what is open and refuses runs once disposed', async () => {
		const fs = new MemoryFileSystem();
		const src = 'Sub Main()\nOpen "d.txt" For Output As #3\nPrint #3, "kept"\nEnd Sub';
		const { p } = program(src, fs);
		await p.run('Main');
		p.dispose();
		expect(text(fs, 'd.txt')).toBe('kept\r\n');
		expect((await p.run('Main')).error?.number).toBe(51);
	});

	it('waits on a file system that answers later', async () => {
		const memory = new MemoryFileSystem();
		const later = <T>(f: () => T): Promise<T> => Promise.resolve().then(f);
		const fs: VbaFileSystem = {
			get writable() {
				return true;
			},
			stat: (path) => later(() => memory.stat(path)),
			read: (path) => later(() => memory.read(path)),
			write: (path, data) => later(() => memory.write(path, data)),
			list: (path) => later(() => memory.list(path)),
			remove: (path) => later(() => memory.remove(path)),
			makeDirectory: (path) => later(() => memory.makeDirectory(path)),
			removeDirectory: (path) => later(() => memory.removeDirectory(path)),
			rename: (from, to) => later(() => memory.rename(from, to)),
		};
		const src = `Function Main() As String
Dim line As String
Open "w.txt" For Output As #1
Print #1, "waited"
Close #1
Name "w.txt" As "v.txt"
Open "v.txt" For Input As #1
Line Input #1, line
Close #1
Main = line & " " & Dir("*.txt")
End Function`;
		const { p } = program(src, fs);
		const r = await p.run('Main');
		expect(r.ok && r.value).toEqual({ vt: 8, v: 'waited v.txt' });
	});

	it('keeps the VBA error number a foreign file system raises', async () => {
		const foreign = Object.assign(new Error('File not found'), {
			name: 'VbaRuntimeError',
			number: 53,
			description: 'File not found',
		});
		const fs = new MemoryFileSystem();
		const failing: VbaFileSystem = {
			get writable() {
				return true;
			},
			stat: () => {
				throw foreign;
			},
			read: (path) => fs.read(path),
			write: (path, data) => fs.write(path, data),
			list: (path) => fs.list(path),
			remove: (path) => fs.remove(path),
			makeDirectory: (path) => fs.makeDirectory(path),
			removeDirectory: (path) => fs.removeDirectory(path),
			rename: (from, to) => fs.rename(from, to),
		};
		const { p } = program('Sub Main()\nDebug.Print FileLen("x.txt")\nEnd Sub', failing);
		const r = await p.run('Main');
		expect(r.ok).toBe(false);
		expect(r.error?.number).toBe(53);
	});

	it('writes back after a host calls into a program object', async () => {
		const fs = new MemoryFileSystem();
		const output: string[] = [];
		const p = compileProgram({
			modules: [
				{
					name: 'Log',
					kind: 'class',
					source:
						'Public Sub Add(ByVal s As String)\nPrint #1, s\nEnd Sub\nPublic Sub Fail()\nPrint #9, "x"\nEnd Sub',
				},
				{
					name: 'Module1',
					kind: 'standard',
					source:
						'Function Main() As Log\nOpen "log.txt" For Output As #1\nSet Main = New Log\nEnd Function',
				},
			],
			session: {
				debug: { print: (line: string) => output.push(line) } as never,
				platform: browserPlatform({ files: fs }),
			},
		});
		const r = await p.run('Main');
		if (!r.ok || r.value?.vt !== 9) throw new Error(JSON.stringify(r));
		const log = r.value.v as VbaObject;
		await log.call('Add', [{ vt: 8, v: 'called' }]);
		expect(text(fs, 'log.txt')).toBe('called\r\n');
		let failure: unknown;
		try {
			await log.call('Fail', []);
		} catch (e) {
			failure = e;
		}
		expect(failure).toBeInstanceOf(VbaCallbackFailure);
		expect((failure as VbaCallbackFailure).result.error?.number).toBe(52);
	});
});

describe('the session meter', () => {
	it('polls the run in progress, so long runtime work sees cancel', () => {
		let cancelled = false;
		const services = new RuntimeServices({
			limits: DEFAULT_EXEC_LIMITS,
			cancel: { isCancelled: () => cancelled },
		});
		services.guard.begin();
		expect(() => services.session.meter?.poll?.()).not.toThrow();
		cancelled = true;
		expect(() => services.session.meter?.poll?.()).toThrow(VbaAbort);
		services.guard.end();
	});

	it('reaches the volume name and the console of the platform', async () => {
		const files = new MemoryFileSystem();
		const named: unknown[] = [];
		const p = compileProgram({
			modules: [
				{
					name: 'M',
					kind: 'standard',
					source: `Sub Main()
Dim f: Set f = CreateObject("Scripting.FileSystemObject")
f.GetDrive("C:").VolumeName = "NEW"
f.GetStandardStream(1).WriteLine f.GetStandardStream(0).ReadLine
End Sub`,
				},
			],
			session: {
				platform: {
					...browserPlatform({
						files: Object.assign(files, { setVolumeName: (n: string) => void named.push(n) }),
					}),
					standardStreams: { stdin: () => 'typed\n', stdout: (t) => void named.push(t) },
				},
			},
		});
		expect(await p.run('Main')).toMatchObject({ ok: true });
		expect(named[0]).toBe('NEW');
		expect(named.slice(1).join('')).toBe('typed\r\n');
	});
});
