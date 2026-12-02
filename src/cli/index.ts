#!/usr/bin/env node
/**
 * glotforge — command-line entry. The commands themselves are in ./main.
 */

import { run } from "./main";

run(process.argv.slice(2), process.cwd()).catch((err) => {
  console.error(`\n[glotforge] ${(err as Error).message}`);
  process.exit(1);
});
