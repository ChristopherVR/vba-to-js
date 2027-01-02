// A typed event-sourced ledger with generics, discriminated unions and a projection registry.
type Money = { readonly amount: number; readonly currency: 'EUR' | 'USD' };
type Event =
	| { type: 'opened'; id: string; owner: string }
	| { type: 'deposited'; id: string; money: Money }
	| { type: 'withdrawn'; id: string; money: Money; reason?: string }
	| { type: 'closed'; id: string };
type Of<T extends Event['type']> = Extract<Event, { type: T }>;
type Handlers<S> = { [T in Event['type']]?: (state: S, event: Of<T>) => S };
interface Projection<S> {
	readonly name: string;
	readonly initial: S;
	readonly on: Handlers<S>;
}
class DomainError extends Error {
	constructor(
		readonly code: 'FUNDS' | 'CLOSED' | 'UNKNOWN',
		message: string,
		readonly details: Partial<Record<string, unknown>> = {},
	) {
		super(message);
		this.name = 'DomainError';
	}
}
class EventStore {
	readonly #events: { seq: number; event: Event }[] = [];
	readonly #views = new Map<string, { projection: Projection<any>; state: unknown }>();
	register<S>(projection: Projection<S>): () => S {
		const view = { projection, state: projection.initial as unknown };
		for (const { event } of this.#events)
			view.state = EventStore.apply(projection, view.state as S, event);
		this.#views.set(projection.name, view);
		return () => view.state as S;
	}
	append(...events: Event[]): number {
		for (const event of events) {
			this.#events.push({ seq: this.#events.length + 1, event });
			for (const view of this.#views.values())
				view.state = EventStore.apply(view.projection, view.state, event);
		}
		return this.#events.length;
	}
	private static apply<S>(p: Projection<S>, state: S, event: Event): S {
		const handler = p.on[event.type] as ((s: S, e: Event) => S) | undefined;
		return handler ? handler(state, event) : state;
	}
	*history(id: string): Generator<readonly [number, Event]> {
		for (const { seq, event } of this.#events) if (event.id === id) yield [seq, event] as const;
	}
}
interface Account {
	owner: string;
	balance: number;
	open: boolean;
}
const accounts: Projection<Readonly<Record<string, Account>>> = {
	name: 'accounts',
	initial: {},
	on: {
		opened: (s, e) => ({ ...s, [e.id]: { owner: e.owner, balance: 0, open: true } }),
		deposited: (s, e) => ({
			...s,
			[e.id]: { ...s[e.id]!, balance: s[e.id]!.balance + e.money.amount },
		}),
		withdrawn: (s, { id, money: { amount } }) => ({
			...s,
			[id]: { ...s[id]!, balance: s[id]!.balance - amount },
		}),
		closed: (s, e) => ({ ...s, [e.id]: { ...s[e.id]!, open: false } }),
	},
};
const totals: Projection<Map<Money['currency'], number>> = {
	name: 'totals',
	initial: new Map(),
	on: {
		deposited: (m, e) =>
			new Map(m).set(e.money.currency, (m.get(e.money.currency) ?? 0) + e.money.amount),
		withdrawn: (m, e) =>
			new Map(m).set(e.money.currency, (m.get(e.money.currency) ?? 0) - e.money.amount),
	},
};
class Bank {
	private readonly view: () => Readonly<Record<string, Account>>;
	constructor(private readonly store: EventStore) {
		this.view = store.register(accounts);
	}
	private need(id: string): Account {
		const a = this.view()[id];
		if (!a) throw new DomainError('UNKNOWN', `no account ${id}`, { id });
		if (!a.open) throw new DomainError('CLOSED', `${id} is closed`);
		return a;
	}
	open(id: string, owner: string): this {
		this.store.append({ type: 'opened', id, owner });
		return this;
	}
	deposit(id: string, amount: number, currency: Money['currency'] = 'EUR'): this {
		this.need(id);
		this.store.append({ type: 'deposited', id, money: { amount, currency } });
		return this;
	}
	withdraw(id: string, amount: number, reason?: string): this {
		const a = this.need(id);
		if (a.balance < amount)
			throw new DomainError('FUNDS', `${a.owner} has ${a.balance}`, { short: amount - a.balance });
		this.store.append({
			type: 'withdrawn',
			id,
			money: { amount, currency: 'EUR' },
			...(reason !== undefined && { reason }),
		});
		return this;
	}
	close(id: string): void {
		this.need(id);
		this.store.append({ type: 'closed', id });
	}
}
const describe = (e: Event): string => {
	switch (e.type) {
		case 'opened':
			return `opened for ${e.owner}`;
		case 'deposited':
		case 'withdrawn':
			return `${e.type} ${e.money.amount.toFixed(2)} ${e.money.currency}${'reason' in e && e.reason ? ` (${e.reason})` : ''}`;
		case 'closed':
			return 'closed';
		default: {
			const never: never = e;
			return never;
		}
	}
};
export function main() {
	const store = new EventStore(),
		bank = new Bank(store);
	bank
		.open('a', 'Ann')
		.deposit('a', 100)
		.withdraw('a', 30.5, 'rent')
		.open('b', 'Bo')
		.deposit('b', 5, 'USD');
	const sums = store.register(totals);
	bank.deposit('b', 1, 'USD');
	for (const act of [
		() => bank.withdraw('b', 50),
		() => bank.close('zz'),
		() => {
			bank.close('a');
			bank.deposit('a', 1);
		},
	]) {
		try {
			act();
		} catch (e) {
			if (e instanceof DomainError)
				console.log(e.name, e.code, e.message, JSON.stringify(e.details));
			else throw e;
		}
	}
	for (const [seq, e] of store.history('a')) console.log(seq, describe(e));
	console.log([...sums()].map(([k, v]) => `${k}=${v}`).join(' '), store.append());
}
