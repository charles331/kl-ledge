// What `ssh <alias> "bash -lc 'exec ledge bridge'"` runs on the other machine, for ssh-projects.test.ts: the real `ledge bridge`,
// on the other daemon's port (argv[2]) instead of the fixed one, so no test ever reaches an installed daemon. GREETING, when set,
// is printed first, as a login shell's profile may (fish: « Now using Node v24.20.0 »).
import { bridge } from '../../../src/cli/bridge.js';

if (process.env.GREETING) process.stdout.write(`${process.env.GREETING}\n`);
await bridge({ port: Number(process.argv[2]) });
