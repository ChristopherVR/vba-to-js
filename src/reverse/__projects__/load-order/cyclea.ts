import { partner } from './cycleb';
export const even = (n: number): boolean => (n === 0 ? true : partner(n - 1));
export const limits = { top: 10 };
