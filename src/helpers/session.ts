// The one piece of state the helpers share: the vba-interpreter session that holds the regional
// settings, the Err object, the Rnd generator, Debug.Print's sink and the MsgBox dialogs. Code
// translated from VBA runs on the current session; a host or a test swaps it with
// `configureHelpers`.
import {
	createSession,
	flushDebug,
	type SessionOptions,
	type VbaSession,
} from 'vba-interpreter/runtime';

/** What `configureHelpers` accepts: the runtime's session options. */
export type HelperOptions = SessionOptions;

/** `Debug.Print x;` keeps its line open for the next one, as VBA does. */
const open = (options: HelperOptions): VbaSession =>
	createSession({ continueDebugLines: true, ...options });

/** Holds the current session. */
class HelperSession {
	private current: VbaSession = open({});

	/** Starts a new session with these settings (a fresh Err, Rnd seed and caches). */
	configure(options: HelperOptions): VbaSession {
		// What an unfinished `Debug.Print x;` left goes to the sink that was there for it.
		flushDebug(this.current);
		this.current = open(options);
		return this.current;
	}

	get session(): VbaSession {
		return this.current;
	}
}

const shared = new HelperSession();

/**
 * Configures the helpers: regional settings (`locale`), where `Debug.Print` writes (`debug`), the
 * MsgBox and InputBox dialogs (`ui`), the clock and time zone. Starts a fresh session (Err is
 * cleared, Rnd starts from VBA's initial seed) and returns it.
 */
export const configureHelpers = (options: HelperOptions = {}): VbaSession =>
	shared.configure(options);

/** The session translated code runs on. */
export const session = (): VbaSession => shared.session;
