// Objects with methods that another file copies.
export interface Theme {
	name: string;
	dark: boolean;
	css(): string;
}

export const light: Theme = {
	name: 'light',
	dark: false,
	css() {
		return `${this.name}:${this.dark}`;
	},
};

export const account = {
	balance: 0,
	get label() {
		return `B${this.balance}`;
	},
	put(n: number) {
		this.balance += n;
		return this;
	},
};
