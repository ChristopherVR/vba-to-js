// What Promise.any is rejected with.
export async function promised(): Promise<void> {
	const no = (m: string) => Promise.reject(new Error(m));
	console.log(await Promise.any([no('a'), Promise.resolve(4)]));
	try {
		await Promise.any([no('x'), no('y')]);
	} catch (e) {
		const a = e as AggregateError;
		console.log(
			a.name,
			a.message,
			a.errors.map((x) => x.message),
			a instanceof AggregateError,
		);
	}
}
