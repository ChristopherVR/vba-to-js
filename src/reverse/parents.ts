// The node around each node of some files, for the passes that look at a place from inside.
import type * as B from '@babel/types';
import { isFunction, isNode } from './desugar/rewrite';

const NOT_WALKED = /^(?:loc|from|extra|\w+Comments)$/;

export class Parents {
	private readonly all = new Map<B.Node, B.Node>();

	constructor(programs: readonly B.Program[]) {
		for (const root of programs) {
			const left: B.Node[] = [root];
			for (let n = left.pop(); n; n = left.pop())
				for (const [key, v] of Object.entries(n)) {
					if (NOT_WALKED.test(key)) continue;
					for (const child of Array.isArray(v) ? v : [v])
						if (isNode(child)) {
							this.all.set(child, n);
							left.push(child);
						}
				}
		}
	}

	of(n: B.Node): B.Node | undefined {
		return this.all.get(n);
	}

	/** The function a node is in; undefined in the code of a module. */
	functionOf(n: B.Node): B.Function | undefined {
		let at = this.all.get(n);
		while (at && !isFunction(at)) at = this.all.get(at);
		return at;
	}

	isInside(n: B.Node, outer: B.Node | null | undefined): boolean {
		for (let at: B.Node | undefined = n; at && outer; at = this.all.get(at))
			if (at === outer) return true;
		return false;
	}
}
