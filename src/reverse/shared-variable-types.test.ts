import { expect, it } from 'vitest';
import { reverseModules } from './index';

it('reads a variable of another module as the type that it is declared with', () => {
	const source = [
		'let step = 1;',
		'const first = step;',
		'step = 5;',
		'class Box { get() { return first; } }',
		'exports.main = () => { console.log(new Box().get(), step); };',
	].join('\n');
	const { modules } = reverseModules([{ fileName: 'app.js', source }]);
	const code = (name: string): string => modules.find((m) => m.name === name)?.code ?? '';
	expect(code('app')).toContain('first As Double');
	// VBA does not compile `Set x = app.first` of a Double, even where it would never run.
	expect(code('Box')).toContain('getValue = app.first');
	expect(code('Box')).not.toContain('Set getValue');
});
