import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { checkOutputRoot } from './collection.mjs';

// flock attaches to the open file description inherited as fd 3. Closing our copy
// (including on SIGKILL) releases the lock without leaving a stale PID file.
export function withWorkspace(config, command, run) {
  const handles = [];
  function lock(directory, shared) {
    const fd = fs.openSync(directory, 'r');
    handles.push(fd);
    const result = spawnSync('flock', ['-n', shared ? '-s' : '-x', '3'], {
      stdio: ['ignore', 'ignore', 'pipe', fd], encoding: 'utf8',
    });
    if (result.status === 1) throw new Error(`Publisher busy: ${directory}. Retry after the other operation finishes.`);
    if (result.status !== 0) {
      throw new Error(`Cannot lock ${directory} with util-linux flock: ${result.error?.message || result.stderr}`);
    }
  }
  function release() {
    for (const fd of handles.reverse()) fs.closeSync(fd);
  }
  let result;
  try {
    lock(config.root, command === 'verify');
    if (command !== 'recover') {
      checkOutputRoot(config, config.stage);
      if (command === 'build') fs.mkdirSync(config.stage, { recursive: true });
      // Even verification revokes and writes stamps. Independent stages can
      // verify the same collection concurrently, but each stage has one writer.
      lock(config.stage, false);
    }
    result = run();
  } catch (error) {
    release();
    throw error;
  }
  if (result instanceof Promise) return result.finally(release);
  release();
  return result;
}
