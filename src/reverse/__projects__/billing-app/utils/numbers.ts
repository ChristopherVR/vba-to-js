export const round2 = (n: number): number => Math.round(n * 100) / 100;
export function money(n: number, currency = 'EUR'): string {
  const [whole, cents] = Math.abs(n).toFixed(2).split('.');
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${n < 0 ? '-' : ''}${currency} ${grouped}.${cents}`;
}
