// An undo stack, commands, a clock of its own and a text buffer.
interface Command {
	do(): void;
	undo(): void;
	readonly label: string;
}
class Buffer {
	private lines: string[] = [''];
	private listeners = new Set<(b: Buffer) => void>();
	on(f: (b: Buffer) => void): () => void {
		this.listeners.add(f);
		return () => {
			this.listeners.delete(f);
		};
	}
	private changed(): void {
		this.listeners.forEach((f) => f(this));
	}
	insert(row: number, col: number, text: string): void {
		const parts = text.split('\n');
		const line = this.lines[row] ?? '';
		const [head, tail] = [line.slice(0, col), line.slice(col)];
		if (parts.length === 1) this.lines[row] = head + text + tail;
		else
			this.lines.splice(
				row,
				1,
				head + parts[0],
				...parts.slice(1, -1),
				parts[parts.length - 1] + tail,
			);
		this.changed();
	}
	remove(row: number, col: number, n: number): string {
		let gone = '';
		while (n > 0) {
			const line = this.lines[row]!;
			const take = Math.min(n, line.length - col);
			gone += line.substring(col, col + take);
			this.lines[row] = line.slice(0, col) + line.slice(col + take);
			n -= take;
			if (n > 0) {
				const next = this.lines.splice(row + 1, 1)[0];
				if (next === undefined) break;
				this.lines[row] += next;
				gone += '\n';
				n--;
			}
		}
		this.changed();
		return gone;
	}
	get text(): string {
		return this.lines.join('\\');
	}
	get length(): number {
		return this.lines.length;
	}
}
class History {
	private done: Command[] = [];
	private undone: Command[] = [];
	run(c: Command): void {
		c.do();
		this.done.push(c);
		this.undone.length = 0;
	}
	undo(): string | null {
		const c = this.done.pop();
		if (!c) return null;
		c.undo();
		this.undone.push(c);
		return c.label;
	}
	redo(): string | null {
		const c = this.undone.pop();
		if (!c) return null;
		c.do();
		this.done.push(c);
		return c.label;
	}
	get sizes(): [number, number] {
		return [this.done.length, this.undone.length];
	}
}
const typing = (b: Buffer, row: number, col: number, text: string): Command => ({
	label: `type ${JSON.stringify(text)}`,
	do: () => b.insert(row, col, text),
	undo: () => {
		b.remove(row, col, text.length);
	},
});
function erasing(b: Buffer, row: number, col: number, n: number): Command {
	let gone = '';
	return {
		get label() {
			return `erase ${gone.length}`;
		},
		do() {
			gone = b.remove(row, col, n);
		},
		undo() {
			b.insert(row, col, gone);
		},
	};
}
const debounce = <A extends unknown[]>(
	f: (...a: A) => void,
	every: number,
): ((...a: A) => void) => {
	let n = 0;
	return (...a) => {
		if (++n % every === 0) f(...a);
	};
};
export function main(): void {
	const b = new Buffer();
	const h = new History();
	let seen = 0;
	const off = b.on(() => {
		seen++;
	});
	b.on(debounce((x: Buffer) => console.log('saved', x.text), 3));
	h.run(typing(b, 0, 0, 'hello'));
	h.run(typing(b, 0, 5, ' big\nworld'));
	h.run(typing(b, 1, 5, '!'));
	console.log(b.text, b.length, h.sizes);
	h.run(erasing(b, 0, 3, 8));
	console.log(b.text, b.length);
	console.log(h.undo(), b.text);
	console.log(h.undo(), h.undo(), b.text, h.sizes);
	off();
	console.log(h.redo(), b.text, seen);
	h.run(typing(b, 0, 0, '> '));
	console.log(h.redo(), b.text, h.sizes);
	while (h.undo() !== null);
	console.log(JSON.stringify(b.text), h.undo(), seen);
}
