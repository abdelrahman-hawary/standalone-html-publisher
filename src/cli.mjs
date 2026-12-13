#!/usr/bin/env node
// Standalone HTML Publisher command line: build, verify, publish.
import { parseArgs } from './args.mjs';
import { loadConfig } from './config.mjs';
import { VERSION } from './version.mjs';

const COMMON = ['config', 'library', 'out'];
const SELECT = ['collection', 'file'];
const COMMANDS = {
  build: { switches: ['pilot'], values: [...COMMON, ...SELECT] },
  verify: { switches: ['pilot'], values: [...COMMON, ...SELECT, 'engine', 'jobs', 'screenshots'] },
  publish: { switches: ['prune'], values: COMMON },
};

const USAGE = `Standalone HTML Publisher ${VERSION}

Usage: publisher <build|verify|publish> [options]

  build     Render the collection into the stage
  verify    Check the stage against its sources in a browser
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
  --prune              publish: remove collection HTML that no longer has a source`;

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') return console.log(USAGE);
  if (command === '--version') return console.log(VERSION);
  if (!Object.hasOwn(COMMANDS, command)) throw new Error(`Unknown command "${command}". Use build, verify or publish.`);
  const options = parseArgs(rest, COMMANDS[command]);
  const config = loadConfig(options);
  if (command === 'build') await (await import('./build.mjs')).build(config, options);
  else if (command === 'verify') {
    const { verify } = await import('./verify/index.mjs');
    if (!await verify(config, options)) process.exitCode = 1;
  } else (await import('./publish.mjs')).publish(config, options);
}

main().catch((error) => {
  console.error(`\nError: ${error.message}`);
  process.exitCode = 1;
});
