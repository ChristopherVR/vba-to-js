/**
 * `import { compileProgram, translateModule, reverseModule } from 'vba-to-js'`
 *
 * The package root: re-exports the compiler (`vba-to-js/compile`), the translator
 * (`vba-to-js/translate`) and the reverse translator (`vba-to-js/reverse`). The helpers
 * translated code imports have their own subpath (`vba-to-js/helpers`).
 *
 * @module vba-to-js
 */
// vba-to-js: two back ends over vba-interpreter's front end (lang + semantic).
// - `vba-to-js/compile`: VBA to sandboxed JavaScript that runs on the vba-interpreter runtime, as a
//   `VbaProgram` of the shared executor contract (fast, not meant to be read).
// - `vba-to-js/translate`: VBA to readable TypeScript that imports `vba-to-js/helpers`.
// - `vba-to-js/reverse`: that TypeScript (or a documented hand-written subset) back to VBA.
// - `vba-to-js/host`: what a host builds the objects a compiled macro sees with.
// See docs/architecture.md for the layers and both pipelines.
export * from './compile/index';
export * from './translate/index';
export * from './reverse/index';
export * from './host/index';
