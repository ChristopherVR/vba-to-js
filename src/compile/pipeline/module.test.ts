// compileToModule writes module names into the header comment of the module: a name that could end
// that comment is refused, and the header stays comments.
import { describe, expect, it } from 'vitest';
import { compileToModule } from './module';

const SOURCE = 'Sub Main()\r\n    Debug.Print "hi"\r\nEnd Sub\r\n';

describe('compileToModule names', () => {
	it('leaves out a module whose name is not a VBA identifier', async () => {
		for (const name of ['M1\nglobalThis.PWNED = 1;\n//', 'M1\u2028globalThis.PWNED = 1;//']) {
			const r = await compileToModule({
				modules: [
					{ name, kind: 'standard', source: SOURCE },
					{ name: 'Good', kind: 'standard', source: SOURCE },
				],
			});
			expect(r.diagnostics.map((d) => d.code)).toEqual(['module-name']);
			expect(r.code).not.toContain('globalThis.PWNED');
			const head = r.code.slice(0, r.code.indexOf('const __vbaToJs_prepared'));
			for (const line of head.split('\n').filter((l) => l !== '')) expect(line).toMatch(/^\/\/ /);
			expect(head).not.toMatch(/[\r\u2028\u2029]/);
		}
	});
});
