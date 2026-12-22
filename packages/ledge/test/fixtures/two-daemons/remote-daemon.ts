// The other machine's daemon for ssh-projects.test.ts: a real server in its own process and its own LEDGE_HOME (the test's env),
// holding the sessions of SEED_SESSIONS. Prints `PORT <n>` once it listens; stops when its stdin ends.
import type { Session } from '@ledge/protocol';
import { startServer } from '../../../src/daemon/server.js';
import { Store } from '../../../src/daemon/store.js';
import { ensureLedgeDir } from '../../../src/paths.js';
import type { Tmux } from '../../../src/tmux.js';

await ensureLedgeDir();
const store = new Store();
for (const s of JSON.parse(process.env.SEED_SESSIONS ?? '[]') as Session[]) store.upsert(s);
const tmux = { setOption: async () => {} } as unknown as Tmux;
const srv = await startServer({ store, tmux, port: 0, daemon: { version: '0.0.0-remote', install: 'npm', systemd: false } });
process.stdout.write(`PORT ${srv.port}\n`);
process.stdin.resume();
process.stdin.on('end', () => { void srv.close().then(() => process.exit(0)); });
