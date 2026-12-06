// The one place generated JavaScript is turned into code. `SandboxLoader` audits the text with
// `SandboxValidator`, then evaluates it as the body of a strict-mode function whose only
// parameter is the frozen runtime facade `$`. Generated code references nothing else (the audit
// proves it), so it cannot reach `globalThis`, `Function`, `process`, `require`, `import()` or the
// prototypes of built-ins, whatever the VBA source says.
//
// Hosts that want a second boundary run the whole program (compiler, loader and runtime) inside a
// Worker without network access, and terminate the Worker to stop a runaway synchronous loop; the
// injected step and time checks already stop one, and `AbortSignal` is honoured whenever the
// program awaits.
import { SandboxValidator } from './validator';

/**
 * Evaluates generated JavaScript: audits it with a `SandboxValidator`, then runs it as the body
 * of a strict-mode function whose only parameter is the frozen runtime facade `$`.
 */
export class SandboxLoader {
	constructor(private readonly validator = new SandboxValidator()) {}

	/** Audits and evaluates `source` with `$` bound to `runtime`; returns what the body returns. */
	load(source: string, runtime: Readonly<Record<string, unknown>>): unknown {
		this.validator.validate(source);
		if (!Object.isFrozen(runtime)) throw new Error('The runtime facade must be frozen');
		// eslint-disable-next-line no-new-func -- the audited, sandboxed evaluation point
		const body = new Function('$', source) as (rt: Readonly<Record<string, unknown>>) => unknown;
		return body.call(undefined, runtime);
	}
}
