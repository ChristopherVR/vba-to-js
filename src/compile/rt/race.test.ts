import { describe, expect, it } from 'vitest';
import { LastingRace } from './race';

describe('waits raced against the end of a run', () => {
	const ending = () => {
		let end: (error: Error) => void = () => undefined;
		const race = new LastingRace(
			new Promise<never>((_, reject) => {
				end = reject;
			}),
		);
		return { race, end: (error: Error) => end(error) };
	};

	it('settle as what they wait for', async () => {
		const { race } = ending();
		await expect(race.against(Promise.resolve(3))).resolves.toBe(3);
		await expect(race.against(Promise.reject(new Error('host')))).rejects.toThrow('host');
	});

	it('reject when the run ends, those that start later too', async () => {
		const { race, end } = ending();
		const never = new Promise<number>(() => undefined);
		const open = [race.against(never), race.against(never)];
		end(new Error('over'));
		for (const wait of open) await expect(wait).rejects.toThrow('over');
		await expect(race.against(never)).rejects.toThrow('over');
	});

	it('leave nothing behind', async () => {
		const { race } = ending();
		for (let i = 0; i < 100; i++) await race.against(Promise.resolve(i));
		expect(race.pending).toBe(0);
	});
});
