// Code at the top level of a file, which the initialiser of the module runs in its place.
let total = 0;
const add = (n: number): number => (total += n);
add(11);
const first = total;
[1, 2, 3].forEach(add);
try { JSON.parse('{'); } catch { add(100); }
switch (first) { case 11: add(1000); break; default: add(5000); }
class Counter { static made = 0; constructor() { Counter.made++; } }
new Counter(); new Counter();
const settings = { level: 1, tags: [] as string[] };
settings.tags.push('base');
if (settings.level > 0) settings.level *= 10;
const copy = { ...settings, tags: [...settings.tags, 'copy'] };
settings.level++;

export function main(): void {
	console.log(first, total, Counter.made);
	console.log(settings, copy);
}
