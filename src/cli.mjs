import path from 'node:path';

export function parseArgs(argv, { switches = [], values = [] } = {}) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    const name = flag.slice(2);
    if (!flag.startsWith('--') || !(switches.includes(name) || values.includes(name))) {
      throw new Error(`Unknown argument: ${flag}`);
    }
    if (Object.hasOwn(options, name)) throw new Error(`Repeated argument: ${flag}`);
    if (switches.includes(name)) {
      options[name] = true;
    } else {
      const value = argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value: ${flag}`);
      options[name] = value;
    }
  }
  if (options.library) options.library = path.resolve(options.library);
  if (options.out) options.out = path.resolve(options.out);
  return options;
}
