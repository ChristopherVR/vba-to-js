// A tree of objects with a parent that is set, cleared and searched.
abstract class Handler {
	private next?: Handler;
	to(h: Handler): Handler {
		this.next = h;
		return h;
	}
	handle(r: string): string | undefined {
		return this.own(r) ?? this.next?.handle(r);
	}
	protected abstract own(r: string): string | undefined;
}
class Ping extends Handler {
	protected own(r: string): string | undefined {
		return r === 'ping' ? 'pong' : undefined;
	}
}
class Echo extends Handler {
	protected own(r: string): string | undefined {
		const m = /^echo (.+)$/.exec(r);
		return m?.[1];
	}
}
class State {
	constructor(
		readonly name: string,
		private readonly on: Record<string, () => State | null>,
	) {}
	next(e: string): State | null {
		return this.on[e]?.() ?? null;
	}
}
const idle: State = new State('idle', { start: () => running });
const running: State = new State('running', { stop: () => idle, fail: () => null });
class Dom {
	readonly kids: Dom[] = [];
	parent?: Dom | undefined;
	constructor(
		readonly tag: string,
		readonly id?: string,
	) {}
	add(...ks: Dom[]): this {
		for (const k of ks) {
			k.parent?.drop(k);
			k.parent = this;
			this.kids.push(k);
		}
		return this;
	}
	drop(k: Dom): void {
		const i = this.kids.indexOf(k);
		if (i >= 0) {
			this.kids.splice(i, 1);
			k.parent = undefined;
		}
	}
	find(id: string): Dom | undefined {
		if (this.id === id) return this;
		for (const k of this.kids) {
			const f = k.find(id);
			if (f) return f;
		}
		return undefined;
	}
	closest(tag: string): Dom | undefined {
		return this.tag === tag ? this : this.parent?.closest(tag);
	}
	toString(): string {
		return `<${this.tag}${this.id ? '#' + this.id : ''}>${this.kids.join('')}</${this.tag}>`;
	}
}
export function main(): void {
	const h = new Ping();
	h.to(new Echo()).to(new Ping());
	console.log(h.handle('ping'), h.handle('echo hi'), h.handle('x'));
	let s: State | null = idle;
	for (const e of ['start', 'stop', 'start', 'fail', 'stop']) {
		s = s?.next(e) ?? null;
		console.log(e, s?.name ?? 'dead', s === idle, s === null);
	}
	const li = new Dom('li', 'one');
	const ul = new Dom('ul').add(li, new Dom('li', 'two').add(new Dom('b', 'deep')));
	const body = new Dom('body').add(ul, new Dom('p'));
	console.log(`${body}`);
	console.log(
		body.find('deep')?.closest('ul')?.tag,
		body.find('deep')?.closest('table'),
		body.find('none')?.closest('ul'),
		body.find('one') === li,
	);
	body.kids[1]!.add(li);
	console.log(String(body), li.parent?.tag, ul.kids.length, ul.parent === body, body.parent);
}
