import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { translateAndRun } from '../translate/test-support/run';
import { reverseModule } from './index';
import { runVba } from './test-support/execute';
import { closeness } from './test-support/vba-compare';

const source = `Option Explicit
Option Base 1
Public count As Long
Private value As Long

Private Function Triple(ByVal n As Long) As Long
    Triple = n * 3
End Function

Public Sub Bump(ByRef n As Long)
    n = n + 1
End Sub

Public Sub Main()
    Debug.Print (Store.count & ":" & Store.value)
    Store.value = 4
    Store.count = Store.Triple(value) + count
    Store.Bump Store.count
    Debug.Print (count & ":" & Store.count & ":" & Triple(Store.value))
End Sub`;

const inputs = [{ kind: 'standard', name: 'Store', source }] as const;

it('reads, writes and passes live qualified bindings without a self import', async () => {
	const { result, printed, error } = await translateAndRun(inputs, 'Store', 'Main');
	const code = result.modules[0]!.code;
	expect(result.diagnostics).toEqual([]);
	expect(code).toContain('get count() { return count; }');
	expect(code).toContain('set value(newValue) { value = newValue; }');
	expect(code).not.toContain("from './Store");
	expect(error, code).toBeNull();
	expect(printed).toEqual(['0:0', '13:13:12']);
	const restored = reverseModule({ fileName: 'Store.ts', source: code });
	expect(restored.diagnostics, code).toEqual([]);
	expect(closeness(source, restored.code), restored.code).not.toBe('different');
	expect(await runVba([restored], 'Main')).toEqual({ lines: printed, error: null });
});

it('keeps edited accessors visible to diagnostics', () => {
	const code = translateModules(inputs).modules[0]!.code;
	for (const changed of [
		code.replace('return count;', 'return count + 1;'),
		code.replace('count = value;', 'count = value + 2;'),
	]) {
		const restored = reverseModule({ fileName: 'Store.ts', source: changed });
		expect(restored.diagnostics, restored.code).not.toHaveLength(0);
	}
});

it('preserves object identity for qualified functions and variables', async () => {
	const module = {
		kind: 'standard',
		name: 'Shelf',
		source: `Option Explicit
Private current As Collection
Private Function ReadCurrent() As Collection
    Set ReadCurrent = Shelf.current
End Function
Public Sub Main()
    Set Shelf.current = New Collection
    Debug.Print (Shelf.ReadCurrent() Is Shelf.current)
End Sub`,
	} as const;
	const { result, printed, error } = await translateAndRun([module], 'Shelf', 'Main');
	const code = result.modules[0]!.code;
	expect(error, code).toBeNull();
	expect(printed).toEqual(['True']);
	const back = reverseModule({ fileName: 'Shelf.ts', source: code });
	expect(back.diagnostics, back.code).toEqual([]);
	expect(back.code).toContain('Shelf.ReadCurrent Is Shelf.current');
	expect(await runVba([back], 'Main')).toEqual({ lines: printed, error: null });
});

it('avoids a module object when a procedure already declares its name', async () => {
	const input = {
		...inputs[0],
		source: source + '\nPublic Sub Another()\n Dim Store As Long\n Debug.Print Store\nEnd Sub',
	};
	const { result, printed, error } = await translateAndRun([input], 'Store', 'Main');
	expect(result.modules[0]?.code).not.toContain('const Store =');
	expect(error).toBeNull();
	expect(printed).toEqual(['0:0', '13:13:12']);
});
