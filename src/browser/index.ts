/**
 * `import { browserPlatform, MemoryFileSystem } from 'vba-to-js/browser'`
 *
 * The platforms a program runs on in a browser (or any engine without Node): what its file
 * statements, `Environ`, the clock and `CreateObject` reach. A program gets only what the options
 * grant; without a platform, file work raises error 445. Pass the platform as `session.platform`
 * to `compileProgram`, to `createProgram` of a standalone module, or to `configureHelpers` for
 * translated code.
 *
 * ```ts
 * import { compileProgram } from 'vba-to-js/compile';
 * import { browserPlatform } from 'vba-to-js/browser';
 *
 * const files = { files: { 'in.csv': 'a,1\r\nb,2\r\n' } };
 * const program = compileProgram({ modules, session: { platform: browserPlatform({ files }) } });
 * ```
 *
 * A standalone module written by `compileToModule` exports the same names from the runtime it
 * carries, so a page that runs one needs nothing installed.
 *
 * @module browser
 */
export {
	MemoryFileSystem,
	OpfsFileSystem,
	browserPlatform,
	environFrom,
	type BrowserPlatformOptions,
	type MemoryFileSystemOptions,
	type OpfsDirectoryHandle,
	type OpfsFileHandle,
	type OpfsFileSystemOptions,
} from 'vba-interpreter/browser';
