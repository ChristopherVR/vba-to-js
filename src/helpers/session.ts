// The one piece of state the helpers share: the vba-interpreter session that holds the regional
// settings, the Err object, the Rnd generator, Debug.Print's sink and the MsgBox dialogs. Code
// translated from VBA runs on the current session; a host or a test swaps it with
// `configureHelpers`.
import { createSession, type SessionOptions, type VbaSession } from 'vba-interpreter/runtime';

/** What `configureHelpers` accepts: the runtime's session options. */
export type HelperOptions = SessionOptions;

/** Holds the current session. */
class HelperSession {
	private current: VbaSession = createSession();

	/** Starts a new session with these settings (a fresh Err, Rnd seed and caches). */
	configure(options: HelperOptions): VbaSession {
		this.current = createSession(options);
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
