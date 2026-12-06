/// <reference lib="webworker" />
// The playground's Worker: the page can terminate it whatever the macro does.
import { analyze, runMacro } from './engine';
import type { FromWorker, ToWorker } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (message: FromWorker) => self.postMessage(message);

self.onmessage = (event: MessageEvent<ToWorker>) => {
	const message = event.data;
	if (message.type === 'analyze') {
		post({ type: 'analysis', id: message.id, analysis: analyze(message.source) });
	} else {
		void runMacro(message.source, message.macro, message.executor).then((outcome) =>
			post({ type: 'done', id: message.id, outcome }),
		);
	}
};
