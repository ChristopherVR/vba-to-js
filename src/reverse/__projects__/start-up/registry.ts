export type Maker = (n: number) => string;
const makers = new Map<string, Maker>();
export const register = (k: string, m: Maker): void => {
	makers.set(k, m);
};
export const make = (k: string, n: number): string => makers.get(k)?.(n) ?? `no ${k}`;
export const names = (): string[] => [...makers.keys()];
