---
title: Contributing
description: How to build, test and change vba-to-js, and the rules contributions follow.
---

# Contributing

Issues and pull requests are welcome at
[github.com/ChristopherVR/vba-to-js](https://github.com/ChristopherVR/vba-to-js). Read the
[architecture notes](./architecture) before changing the compiler: they list the layers, the
main classes and where a new statement or runtime operation goes.

## Commands

```sh
bun install
bun run typecheck
bun run test            # unit tests, the conformance corpus and the documentation examples
bun run build
bun run test:package    # pack, install the tarball in a clean folder, run a macro
bun run bench           # VBA_INTERP=<path to vba-interpreter's src/interp/index.ts> to compare
```

## Development setup

vba-to-js uses vba-interpreter's parser and VBA rules, and its conformance corpus (VBA cases with
output captured from real Excel). The package depends on the released vba-interpreter from npm.

- The conformance suite reads the corpus from a vba-interpreter checkout (by default
  `../vba-to-js-deps/vba-interpreter`, or `VBA_INTERPRETER_DIR`), since the corpus is not in the
  interpreter's package; without one it is skipped.
- To work against an unreleased vba-interpreter change, link a checkout in its place (this
  changes no tracked file; `bun install --force` goes back to the registry package):

```sh
git clone https://github.com/ChristopherVR/vba-interpreter.git ../vba-to-js-deps/vba-interpreter
node scripts/link-interpreter.mjs --build
```

## The documentation site

```sh
bun run docs:dev        # http://localhost:5173/vba-to-js/
bun run docs:build      # what CI runs: TypeDoc, then VitePress (dead links fail the build)
bun run docs:preview -- --port 8293
```

- Pages never contain code typed into them. Every TypeScript example is a script in
  `docs/examples/` with the output it must log next to it (`<name>.output.txt`), shown with a
  snippet import; every VBA example in `docs/examples/vba/` records what `Main` prints, and the
  tests run it with both the compiler and the interpreter. `bun run test` fails when an example
  and its output disagree, when a page writes code inline, or when an example is shown nowhere.
- The API reference is generated from the TSDoc comments of every subpath in `package.json`
  `exports`. Document an exported symbol where it is declared, and give a new subpath's entry
  file an `@module <subpath>` tag.

## Rules

- Clean room: only the published VBA specifications, Microsoft's public documentation and the
  observable output of Office through its documented automation. Never inspect Office binaries
  and never copy code from, or name, other VBA implementations.
- Generated code is evaluated only by `SandboxLoader`, after `SandboxValidator` has checked it.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org).
