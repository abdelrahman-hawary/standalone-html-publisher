#!/usr/bin/env node
// Standalone HTML Publisher command line.
import { parseArgs } from './args.mjs';
import { loadConfig } from './config.mjs';
import { VERSION } from './version.mjs';

const COMMON = ['config', 'library', 'out'];
const SELECT = ['collection', 'file'];
const COMMANDS = {
  build: { switches: ['pilot'], values: [...COMMON, ...SELECT] },
  verify: { switches: ['pilot'], values: [...COMMON, ...SELECT, 'engine', 'jobs', 'screenshots'] },
  library: { switches: ['all-engines'], values: COMMON },
  recover: { switches: [], values: ['config', 'library'] },
  publish: { switches: ['prune'], values: COMMON },
};

const USAGE = `Standalone HTML Publisher ${VERSION}

Usage: standalone-html-publisher <build|verify|library|publish|recover> [options]

  build     Render the collection into the stage
  verify    Check the stage against its sources in a browser
  library   Prepare and verify the optional offline Library.html
  recover   Restore an interrupted publication without a stage
  publish   Install the verified stage into the collection

Options
  --config FILE        Configuration file (default: ./publisher.json, then the user config)
  --out DIR            Stage directory (default: a per-configuration directory in the user cache)
  --library DIR        Collection root, overriding the configured root
  --collection CODE    build, verify: only this collection
  --file TEXT          build, verify: only sources whose name contains TEXT
  --pilot              build, verify: only the configured pilot documents
  --engine NAME        verify: chromium (default), firefox or webkit
  --jobs N             verify: documents checked in parallel (1-8)
  --screenshots DIR    verify: save captures at 390 and 1440 px
  --all-engines        library: check the entry point in all three browsers
  --prune              publish: remove collection HTML that no longer has a source`;

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') return console.log(USAGE);
  if (command === '--version') return console.log(VERSION);
  if (!Object.hasOwn(COMMANDS, command)) throw new Error(`Unknown command "${command}". Use build, verify, library, publish or recover.`);
  const options = parseArgs(rest, COMMANDS[command]);
  const config = loadConfig(options);
  if (command === 'build') await (await import('./build.mjs')).build(config, options);
  else if (command === 'verify') {
    const { verify } = await import('./verify/index.mjs');
    if (!await verify(config, options)) process.exitCode = 1;
  } else if (command === 'library') {
    const { prepareLibrary } = await import('./library/prepare.mjs');
    await prepareLibrary(config, { allEngines: options['all-engines'] });
  } else {
    const { publish, recover } = await import('./publish.mjs');
    if (command === 'recover') recover(config);
    else publish(config, options);
  }
}

main().catch((error) => {
  console.error(`\nError: ${error.message}`);
  process.exitCode = 1;
});
