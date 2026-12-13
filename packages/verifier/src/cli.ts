#!/usr/bin/env node
/**
 * Script entry point: `npm run verify -- <file.json> [--decks]`.
 * Exit code 0: every hand verified; 1: something did not; 2: the file could not be read.
 */

import { run } from './run.js';

process.exitCode = await run(process.argv.slice(2), (line) => {
  console.log(line);
});
