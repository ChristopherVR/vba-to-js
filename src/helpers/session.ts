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

/** The objects behind the project's UserForms. */
export interface FormHost {
	/**
	 * The object behind each instance of the form module `form`: its members (`Show`, `Caption`,
	 * the controls) complete the instance's. It calls `raise` for the events the form handles:
	 * `raise('Click')` runs UserForm_Click, `raise('OK_Click')` the handler of the control OK, and
	 * the result holds the arguments as the handler left them (`Cancel`). Without an object a form
	 * only runs as code. In a project translated with `async: true` the object may come as a
	 * Promise, and so does the result of `raise` when the handler waits: await it before reading it.
	 */
	readonly createUserForm?: (
		form: string,
		raise: (event: string, ...args: unknown[]) => unknown[],
	) => object | undefined | Promise<object | undefined>;
	/**
	 * Closes a form after UserForm_QueryClose accepted `Unload`. Answers whether it was visible, so
	 * that UserForm_Deactivate runs.
	 */
	readonly unloadUserForm?: (form: string, object: object) => boolean | Promise<boolean>;
}

/** What JavaScript gets for a number that has more digits than its own can hold. */
export interface NumberOptions {
	/**
	 * Rounds a LongLong, a Currency or a Decimal that JavaScript cannot hold where it leaves
	 * translated code. By default that raises error 6, so that no digit is lost in silence.
	 */
	readonly roundNumbers?: boolean;
}

/** What `configureHelpers` accepts: the runtime's session options and the form objects. */
export interface HelperOptions extends SessionOptions, FormHost, NumberOptions {}

/** `Debug.Print x;` keeps its line open for the next one, as VBA does. */
const open = (options: SessionOptions): VbaSession =>
	createSession({ continueDebugLines: true, ...options });

/** Holds the current session. */
class HelperSession {
	private current: VbaSession = open({});
	forms: FormHost & NumberOptions = {};

	/** Starts a new session with these settings (a fresh Err, Rnd seed and caches). */
	configure({
		createUserForm,
		unloadUserForm,
		roundNumbers,
		...options
	}: HelperOptions): VbaSession {
		this.forms = {
			...(createUserForm ? { createUserForm } : {}),
			...(unloadUserForm ? { unloadUserForm } : {}),
			...(roundNumbers ? { roundNumbers } : {}),
		};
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
 * MsgBox and InputBox dialogs (`ui`), the clock and time zone, and the objects behind UserForms
 * (`createUserForm`). Starts a fresh session (Err is
 * cleared, Rnd starts from VBA's initial seed) and returns it.
 */
export const configureHelpers = (options: HelperOptions = {}): VbaSession =>
	shared.configure(options);

/** The session translated code runs on. */
export const session = (): VbaSession => shared.session;

/** The objects behind UserForms and the rounding of numbers, as configured. */
export const formHost = (): FormHost & NumberOptions => shared.forms;
