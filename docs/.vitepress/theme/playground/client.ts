// The page side of the playground's Worker: requests by id. The Worker starts on the first
// request; Stop terminates it and every pending run ends as cancelled.
import type { Analysis, Executor, FromWorker, Outcome, ToWorker } from './protocol';

type Pending =
	| { readonly kind: 'analysis'; readonly resolve: (a: Analysis) => void }
	| { readonly kind: 'run'; readonly resolve: (o: Outcome) => void };

/** The outcome a run reports when the Worker was terminated under it. */
export const STOPPED: Outcome = {
	status: 'cancel',
	detail: 'Stopped: the Worker was terminated.',
	printed: [],
	steps: 0,
	prepareMs: 0,
	runMs: 0,
};

export class PlaygroundClient {
	private worker: Worker | null = null;
	private nextId = 1;
	private readonly pending = new Map<number, Pending>();

	analyze(source: string): Promise<Analysis> {
		return new Promise((resolve) => {
			const id = this.track({ kind: 'analysis', resolve });
			this.send({ type: 'analyze', id, source });
		});
	}

	run(source: string, macro: string, executor: Executor): Promise<Outcome> {
		return new Promise((resolve) => {
			const id = this.track({ kind: 'run', resolve });
			this.send({ type: 'run', id, source, macro, executor });
		});
	}

	stop(): void {
		this.worker?.terminate();
		this.worker = null;
		for (const p of this.pending.values()) if (p.kind === 'run') p.resolve(STOPPED);
		this.pending.clear();
	}

	private track(p: Pending): number {
		const id = this.nextId++;
		this.pending.set(id, p);
		return id;
	}

	private send(message: ToWorker): void {
		if (!this.worker) {
			this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
			this.worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
		}
		this.worker.postMessage(message);
	}

	private receive(message: FromWorker): void {
		const p = this.pending.get(message.id);
		if (!p) return;
		this.pending.delete(message.id);
		if (message.type === 'analysis' && p.kind === 'analysis') p.resolve(message.analysis);
		else if (message.type === 'done' && p.kind === 'run') p.resolve(message.outcome);
	}
}
