#!/usr/bin/env node
/**
 * The `vba-to-js` command: `vba-to-js translate <file.bas|.cls|.frm|dir> [--out dir]` writes readable
 * TypeScript, `vba-to-js reverse <file.ts|dir> [--out dir]` writes it back as VBA, and
 * `vba-to-js compile <file.bas|.cls|.frm|dir> [--out dir]` writes a fast standalone program.js. Run
 * `vba-to-js help` for the options.
 *
 * @module cli
 */
import process from 'node:process';
import { runCli } from './run';

process.exitCode = await runCli(process.argv.slice(2), {
	stdout: (text) => process.stdout.write(text),
	stderr: (text) => process.stderr.write(text),
});
