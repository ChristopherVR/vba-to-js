// `DoEvents`: lets the host's other work run, then goes on. `setTimeout` waits for the next tick of
// the system's timer (15 ms on Windows, 4 ms in a browser), which a loop with a DoEvents in it
// would spend most of its time on; `setImmediate` and a message to oneself come right after.
type Task = () => void;

interface Port {
	onmessage: Task | null;
	postMessage(message: null): void;
}

/** What the engine may have to run a task after the ones that wait. */
interface Engine {
	readonly setImmediate?: (task: Task) => unknown;
	readonly MessageChannel?: new () => { readonly port1: Port; readonly port2: Port };
	readonly setTimeout?: (task: Task, ms: number) => unknown;
}

/** How `engine` runs a task once those already waiting have had their turn. */
export function scheduler(engine: Engine): (task: Task) => void {
	const { setImmediate: immediate, MessageChannel: Channel, setTimeout: timer } = engine;
	if (immediate) return (task) => void immediate(task);
	if (Channel) {
		const waiting: Task[] = [];
		const { port1, port2 } = new Channel();
		port1.onmessage = () => waiting.shift()?.();
		return (task) => {
			waiting.push(task);
			port2.postMessage(null);
		};
	}
	return (task) => (timer ? void timer(task, 0) : task());
}

/** A loop that yields this often in so few milliseconds only waits (`Do While Timer < t + 5`). */
const SPIN = 1000;
const SPIN_MS = 10;

/** {@link scheduler}, except that a loop that only waits rests on the timer now and then: it would
 * use up the run's steps, and the processor. */
export function resting(engine: Engine, now: () => number = Date.now): (task: Task) => void {
	const run = scheduler(engine);
	const { setTimeout: timer } = engine;
	let count = 0;
	let since = now();
	return (task) => {
		if (++count < SPIN) return run(task);
		const spins = now() - since < SPIN_MS;
		count = 0;
		if (!spins || !timer) {
			since = now();
			return run(task);
		}
		timer(() => {
			since = now();
			task();
		}, 0);
	};
}

let schedule: ((task: Task) => void) | undefined;

/** Resolves once the host's waiting work has had its turn. */
export function yieldToHost(): Promise<void> {
	schedule ??= resting(globalThis as unknown as Engine);
	return new Promise((resolve) => schedule?.(resolve));
}
