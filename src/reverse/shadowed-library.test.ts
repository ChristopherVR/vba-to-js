import { createInterpreter } from 'vba-interpreter';
import { expect, it } from 'vitest';
import { translateModules } from '../translate/index';
import { reverseModules } from './index';

it('retains a library call when its aliased helper shares a name with a project procedure', async () => {
	const source = [
		'Attribute VB_Name = "Shadow"',
		'Private Function Sqr(ByVal value As Double) As Double',
		'    Sqr = value + 100',
		'End Function',
		'Public Function Main() As Double',
		'    Main = VBA.Math.Sqr(81) + Sqr(1)',
		'End Function',
	].join('\r\n');
	const translated = translateModules([{ name: 'Shadow', kind: 'standard', source }]);
	expect(translated.modules[0]?.code).toContain('Sqr as vba_Sqr');
	const reversed = reverseModules(
		translated.modules.map(({ fileName, code }) => ({ fileName, source: code })),
	);
	const body = reversed.modules[0]?.code ?? '';
	expect(body).toContain('VBA.Sqr(81) + Sqr(1)');
	const program = createInterpreter({
		modules: [{ name: 'Shadow', kind: 'standard', source: body }],
	});
	expect(await program.run('Main')).toMatchObject({ ok: true, value: { vt: 5, v: 110 } });
});
