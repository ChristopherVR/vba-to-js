import { even, limits } from './cyclea';
export const names = ['odd', 'even'];
export const partner = (n: number): boolean => (n === 0 ? false : even(n - 1));
export const label = (n: number) => `${names[even(n) ? 1 : 0]}/${limits.top}`;
