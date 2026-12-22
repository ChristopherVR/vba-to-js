import { expect, it } from 'vitest';
import { compileProgram } from '../compile/index';
import { NameAllocator } from './names-alloc';
import { SupportLibrary } from './support';

it('holds only procedures the VBA editor accepts', () => {
	const support = new SupportLibrary(new NameAllocator());
	for (const name of SupportLibrary.all) support.call(name);
	const source = (support.render('    ') ?? []).join('\r\n');
	const program = compileProgram({
		modules: [{ name: support.name, kind: 'standard', source }],
	});
	expect(program.diagnostics).toEqual([]);
	program.dispose();
});
