import type { Scene } from '../scene';
export type System = (s: Scene) => number;
const all: Record<string, System> = {};
export const register = (n: string, s: System): void => {
	all[n] = s;
};
export const systems = (): string[] => Object.keys(all);
export const runSystem = (n: string, s: Scene): number | undefined => all[n]?.(s);
