import './stack.spec';
import { runAll } from './framework';
export async function main(): Promise<void> {
	console.log(await runAll((s) => console.log(s)));
}
