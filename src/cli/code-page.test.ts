import { describe, expect, it } from 'vitest';
import { CodePage } from './code-page';

describe('CodePage', () => {
	it('is 1252 unless another is named', () => {
		const page = new CodePage();
		expect(page.decode(Uint8Array.from([0x80, 0x93, 0xe9, 0x94]))).toBe('€“é”');
		expect([...(page.encode('€“é”') ?? [])]).toEqual([0x80, 0x93, 0xe9, 0x94]);
	});

	it('gives every byte of 1252 back', () => {
		const all = Uint8Array.from({ length: 256 }, (_, i) => i);
		const page = new CodePage();
		expect([...(page.encode(page.decode(all)) ?? [])]).toEqual([...all]);
	});

	it('takes the numbers of other code pages', () => {
		for (const [name, text] of [
			['1250', 'łódź'],
			['1251', 'Привет'],
			['932', '日本 ｱ x'],
			['936', '中文'],
			['949', '한글'],
			['950', '中文'],
		] as const) {
			const page = new CodePage(name);
			const bytes = page.encode(`s = "${text}"`);
			expect(bytes && page.decode(bytes)).toBe(`s = "${text}"`);
		}
	});

	it('has no form for a character of the code that is not in the page', () => {
		expect(new CodePage().encode('s = "→"')).toBeNull();
	});

	it('writes one in a remark as its letter or a question mark', () => {
		const text = (s: string): string | undefined => new CodePage().encode(s)?.toString('latin1');
		expect(text('x = 1 \' "a" → ł č 😀\r\ny = "it\'s"')).toBe(
			'x = 1 \' "a" ? ? c ?\r\ny = "it\'s"',
		);
		expect(new CodePage().encode('s = "it\'s →"')).toBeNull();
	});

	it('refuses what is no code page', () => {
		expect(() => new CodePage('12520')).toThrow('--code-page');
		expect(() => new CodePage('utf-8')).toThrow('--code-page');
	});
});
