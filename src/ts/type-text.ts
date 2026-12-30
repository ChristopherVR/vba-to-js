// The gate for type annotations. The tree carries types as text (`Ref<Long>`, `Variant[]`,
// `(a: Long) => void`), so before the printer writes one it checks that the text is a type and
// nothing else: names joined by `.`, type arguments, `[]`, unions and function types. Text that
// could close the annotation and start code (`;`, `=`, braces, line breaks) never passes. The one
// quoted text is the dotted name of a class of a library as a type argument
// (`VbObject<'DAO.Recordset'>`), which holds letters, digits, `_` and `.` only.

const CLASS_NAME = /^'\p{L}[\p{L}\p{N}_]*(?:\.\p{L}[\p{L}\p{N}_]*)+'/u;
const NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*/u;

/** Thrown when the tree holds text that is not safe to print; the translator reports it. */
export class UnsafeOutputError extends Error {
	constructor(what: string, text: string) {
		super(`Refused to print ${what} ${JSON.stringify(text.slice(0, 80))}`);
		this.name = 'UnsafeOutputError';
	}
}

class TypeReader {
	private at = 0;

	constructor(private readonly text: string) {}

	/** Whether the whole text is one type. */
	read(): boolean {
		return this.type() && this.skip() && this.at === this.text.length;
	}

	private skip(): true {
		while (this.text[this.at] === ' ') this.at++;
		return true;
	}

	private eat(token: string): boolean {
		this.skip();
		if (!this.text.startsWith(token, this.at)) return false;
		this.at += token.length;
		return true;
	}

	private name(): boolean {
		this.skip();
		const m = NAME.exec(this.text.slice(this.at));
		if (!m) return false;
		this.at += m[0].length;
		return true;
	}

	/** `'DAO.Recordset'`. */
	private className(): boolean {
		this.skip();
		const m = CLASS_NAME.exec(this.text.slice(this.at));
		this.at += m?.[0].length ?? 0;
		return m !== null;
	}

	private type(): boolean {
		if (!this.postfix()) return false;
		while (this.eat('|')) if (!this.postfix()) return false;
		return true;
	}

	private postfix(): boolean {
		if (!this.primary()) return false;
		while (this.eat('[')) if (!this.eat(']')) return false;
		return true;
	}

	private primary(): boolean {
		this.skip();
		if (this.text[this.at] === '(') return this.parenthesised();
		if (this.eat('[')) return this.tuple();
		if (!this.name()) return false;
		while (this.eat('.')) if (!this.name()) return false;
		if (this.eat('<')) {
			do if (!this.className() && !this.type()) return false;
			while (this.eat(','));
			return this.eat('>');
		}
		return true;
	}

	/** `[a: T, b?: U]` or `[T, U]`, after the `[`. */
	private tuple(): boolean {
		if (this.eat(']')) return true;
		do {
			this.eat('...');
			const start = this.at;
			// A label (`a:` or `a?:`) is optional; without one the element is a bare type.
			const labelled = this.name() && (this.eat('?'), this.eat(':'));
			if (!labelled) this.at = start;
			if (!this.type()) return false;
		} while (this.eat(','));
		return this.eat(']');
	}

	/** `(T)` or a function type `(a: T, ...b: U[]) => R`. */
	private parenthesised(): boolean {
		const start = this.at;
		this.at++;
		if (this.type() && this.eat(')') && !this.peekArrow()) return true;
		this.at = start + 1;
		if (!this.eat(')')) {
			do {
				this.eat('...');
				if (!this.name()) return false;
				this.eat('?');
				if (!this.eat(':') || !this.type()) return false;
			} while (this.eat(','));
			if (!this.eat(')')) return false;
		}
		return this.eat('=>') && this.type();
	}

	private peekArrow(): boolean {
		const at = this.at;
		const arrow = this.eat('=>');
		this.at = at;
		return arrow;
	}
}

/** Whether `text` is a type annotation the printer may write. */
export const isTypeText = (text: string): boolean =>
	text.length <= 2_000 && new TypeReader(text).read();

/** `text` when it is a type annotation; throws {@link UnsafeOutputError} otherwise. */
export function typeText(text: string): string {
	if (!isTypeText(text)) throw new UnsafeOutputError('the type', text);
	return text;
}
