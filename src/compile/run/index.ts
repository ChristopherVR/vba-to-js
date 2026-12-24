// The run-time half of the compiler: what a standalone module written by `compileToModule`
// includes (bundled with the VBA runtime it uses), and what `compileProgram` calls in process.
export { type BodyLoader, type RunOptions } from './instantiate';
export { createStandalone, type StandaloneOptions } from './standalone';
export type { PreparedProgram } from './prepared';
// What a host of a standalone module builds its objects with, from the runtime the module carries.
export * from '../../host/index';
// The browser platforms, so a standalone module can be given files with nothing installed.
export * from '../../browser/index';
