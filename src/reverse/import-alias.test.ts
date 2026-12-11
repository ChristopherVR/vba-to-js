import { expect, it } from 'vitest';
import { reverseModules } from './index';
import { runVba } from './test-support/execute';

it('keeps aliased imports qualified when VBA declarations would capture the exported name', async () => {
	const result = reverseModules([
		{
			fileName: 'Config.ts',
			source:
				'export const count = 77; export function readValue(x: number): number { return x + 10; }',
		},
		{
			fileName: 'Defaults.ts',
			source: 'export const count = 100;',
		},
		{
			fileName: 'Consumer.ts',
			source: `import { count as settingsCount, readValue as readSetting } from './Config';
import { count as defaultCount } from './Defaults';
export function total(count: number): number { return count + settingsCount + defaultCount; }
export function resolveValue(): number {
	const value = readSetting(1);
	let readValue = 30;
	return value + readValue;
}
export function Main(): void { console.log(String(total(3)) + ':' + String(resolveValue())); }
`,
		},
	]);
	expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
	const consumer = result.modules.find(({ name }) => name === 'Consumer');
	expect(consumer?.code).toContain('count + Config.count + Defaults.count');
	expect(consumer?.code).toContain('Config.readValue(1)');
	expect(await runVba(result.modules, 'Main')).toEqual({ lines: ['180:41'], error: null });
});

it('keeps an aliased import distinct from a local in its actual rendered behavior', async () => {
	const result = reverseModules([
		{ fileName: 'Config.ts', source: 'export const value = 77;' },
		{
			fileName: 'Consumer.ts',
			source: `import { value as configured } from './Config';
export function Main(): void {
	let value: number = 3;
	console.log(String(value) + ':' + String(configured));
}
`,
		},
	]);
	expect(await runVba(result.modules, 'Main')).toEqual({ lines: ['3:77'], error: null });
});

it('keeps an unaliased import distinct from case-different VBA locals and parameters', async () => {
	const result = reverseModules([
		{ fileName: 'Config.ts', source: 'export const amount = 77;' },
		{
			fileName: 'Consumer.ts',
			source: `import { amount } from './Config';
export function compute(AMOUNT: number): number { return AMOUNT * 100 + amount; }
export function earlier(): number {
	const saved = amount;
	let AMOUNT: number = 8;
	return saved + AMOUNT;
}
export function shadow(amount: number): number { return amount + 1; }
export function Main(): void {
	console.log(String(compute(3)) + ':' + String(earlier()) + ':' + String(shadow(9)));
}
`,
		},
	]);
	expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
	expect(await runVba(result.modules, 'Main')).toEqual({ lines: ['377:85:10'], error: null });
});

it('resolves namespace members through a matching local shadow, not the import', async () => {
	const result = reverseModules([
		{ fileName: 'Config.ts', source: 'export const amount = 77;' },
		{
			fileName: 'Consumer.ts',
			source: `import * as settings from './Config';
class LocalConfig { amount: number = 9; }
function shadow(settings: LocalConfig): number { return settings.amount; }
function different(SETTINGS: LocalConfig): number { return SETTINGS.amount + settings.amount; }
export function Main(): void {
	const local = new LocalConfig();
	console.log(String(shadow(local)) + ':' + String(different(local)) + ':' + String(settings.amount));
}
`,
		},
	]);
	expect(result.diagnostics.filter((entry) => entry.severity === 'error')).toEqual([]);
	expect(await runVba(result.modules, 'Main')).toEqual({ lines: ['9:86:77'], error: null });
});
