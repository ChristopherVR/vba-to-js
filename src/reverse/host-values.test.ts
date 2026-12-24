// What the host gives is never looked up by name: its members are written as members.
import { expect, it } from 'vitest';
import { reverseModules } from './index';

it('writes members of host objects as members, also through variables', () => {
	const source = `import { host } from './host';
export function go(s: string): void {
	host.Sink.Add(s);
	const q = { Value: 1 };
	const r = host.ActiveSheet.Range('A1');
	r.Value = q.Value;
	r.Font.Bold = true;
	const f: any = r.Font;
	f.Italic = true;
}
`;
	const code = reverseModules([{ fileName: 'Go.ts', source }]).modules[0]?.code ?? '';
	expect(code).toContain('Sink.Add s');
	expect(code).toContain('r.Value = q("Value")');
	expect(code).toContain('r.Font.Bold = True');
	expect(code).toContain('f.Italic = True');
	expect(code).not.toMatch(/GetMember|SetMember|CallMember/);
});
