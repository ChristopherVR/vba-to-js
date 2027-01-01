// A debounced function: a timer that closures share.
const debounce = (f: (...a: number[]) => void, ms: number) => {
	let t: ReturnType<typeof setTimeout> | undefined;
	return (...a: number[]) => {
		clearTimeout(t);
		t = setTimeout(() => f(...a), ms);
	};
};
export async function main(): Promise<void> {
	const d = debounce((x) => console.log('ran', x), 5);
	d(1);
	d(2);
	d(3);
	console.log('sync');
	await new Promise((r) => setTimeout(r, 30));
	d(4);
	await new Promise((r) => setTimeout(r, 30));
	console.log('end');
}
