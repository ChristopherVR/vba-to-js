import { Money, type Currency } from './money';
export type Event =
	| { type: 'opened'; id: string; currency: Currency }
	| { type: 'deposited'; amount: Money; memo?: string }
	| { type: 'withdrawn'; amount: Money }
	| { type: 'closed' };
export interface State {
	id: string;
	balance: Money;
	open: boolean;
	history: string[];
}
export const initial = (): State => ({
	id: '',
	balance: Money.zero('EUR'),
	open: false,
	history: [],
});
export function apply(s: State, e: Event): State {
	switch (e.type) {
		case 'opened':
			return { ...s, id: e.id, open: true, balance: Money.zero(e.currency) };
		case 'deposited':
			return {
				...s,
				balance: s.balance.plus(e.amount),
				history: [...s.history, `+${e.amount}${e.memo ? ` (${e.memo})` : ''}`],
			};
		case 'withdrawn':
			return {
				...s,
				balance: s.balance.plus(e.amount.times(-1)),
				history: [...s.history, `-${e.amount}`],
			};
		case 'closed':
			return { ...s, open: false };
		default: {
			const never: never = e;
			return never;
		}
	}
}
