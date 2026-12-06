/**
 * `import { nodePlatform } from 'vba-to-js/node'`
 *
 * The platform a program runs on in Node: its files live in one folder of the machine (`root`),
 * read-only unless `write` is set; `Environ` sees only the variables listed in `env`. A program
 * gets only what the options grant. Pass it as `session.platform` to `compileProgram`, to
 * `createProgram` of a standalone module, or to `configureHelpers` for translated code. This
 * entry imports `node:fs`; browser code uses `vba-to-js/browser`.
 *
 * ```ts
 * import { compileProgram } from 'vba-to-js/compile';
 * import { nodePlatform } from 'vba-to-js/node';
 *
 * const platform = nodePlatform({ root: './data', write: true, env: ['USERNAME'] });
 * const program = compileProgram({ modules, session: { platform } });
 * ```
 *
 * @module node
 */
export {
	NodeFileSystem,
	environFrom,
	nodePlatform,
	type NodeFileSystemOptions,
	type NodePlatformOptions,
} from 'vba-interpreter/node';
