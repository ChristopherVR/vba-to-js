// The code page the VBA editor keeps modules in: the one of the PC's Windows, 1252 in most of Europe
// and the Americas. A file it exported says nowhere which one that was.
import { UsageError } from './args';

/** Code pages of Windows whose number is not in the name an encoding has. */
const NAMES: Readonly<Record<string, string>> = {
	'874': 'windows-874',
	'932': 'shift_jis',
	'936': 'gbk',
	'949': 'euc-kr',
	'950': 'big5',
};

/** A remark: an apostrophe outside a text, to the end of the line. */
const LINE = /^((?:[^"'\r\n]|"(?:[^"\r\n]|"")*")*)('[^\r\n]*)/gm;

export class CodePage {
	private readonly decoder: InstanceType<typeof TextDecoder>;
	private bytes: Map<string, readonly number[]> | null = null;

	/** @param name `1250`, `windows-1250`, `shift_jis`. */
	constructor(name = '1252') {
		const label = NAMES[name] ?? (/^125\d$/.test(name) ? `windows-${name}` : name);
		try {
			this.decoder = new TextDecoder(label);
		} catch {
			throw new UsageError(`--code-page does not know ${name}: give a number such as 1250 or 932`);
		}
		if (/^utf-/.test(this.decoder.encoding))
			throw new UsageError('--code-page needs a code page of Windows such as 1252');
	}

	decode(bytes: Uint8Array): string {
		return this.decoder.decode(bytes);
	}

	/**
	 * Text as the editor imports it, or null when a character of the code is not in the code page. In
	 * a remark such a character is the letter without its accent, or a question mark.
	 */
	encode(text: string): Buffer | null {
		const map = this.map();
		const fits = (c: string): boolean => map.has(c);
		const code = text.replace(LINE, (_, before: string, remark: string) => {
			const plain = [...remark].map((c) => {
				const letter = c.normalize('NFD').charAt(0);
				return [...c].every(fits) && c.length === 1 ? c : fits(letter) ? letter : '?';
			});
			return before + plain.join('');
		});
		const out: number[] = [];
		for (const c of code.split('')) {
			const bytes = map.get(c);
			if (!bytes) return null;
			out.push(...bytes);
		}
		return Buffer.from(out);
	}

	/** The bytes of each character. */
	private map(): Map<string, readonly number[]> {
		if (this.bytes) return this.bytes;
		const map = new Map<string, readonly number[]>();
		const add = (bytes: readonly number[]): void => {
			const c = this.decode(Uint8Array.from(bytes));
			if (c.length === 1 && c !== '\ufffd' && !map.has(c)) map.set(c, bytes);
		};
		for (let i = 0; i < 256; i++) add([i]);
		if (!/^(?:windows|iso|koi|ibm|mac)/.test(this.decoder.encoding))
			for (let lead = 0x81; lead < 0xff; lead++)
				for (let trail = 0x40; trail < 0xff; trail++) add([lead, trail]);
		this.bytes = map;
		return map;
	}
}
