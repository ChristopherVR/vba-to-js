// vba-to-js: two back ends over vba-interpreter's front end (lang + semantic).
// - `vba-to-js/compile`: VBA to sandboxed JavaScript that runs on the vba-interpreter runtime, as a
//   `VbaProgram` of the shared executor contract (fast, not meant to be read).
// See docs/architecture.md for the layers and both pipelines.
export * from './compile/index';
