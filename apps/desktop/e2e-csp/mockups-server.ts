// Ouvrir les maquettes, CSP check: the daemon's real mockup route and lists (packages/ledge/src/daemon/mockups.ts), alone on a port of
// its own, never the real daemon's. Its URLs say 127.0.0.1:47831, as the installed daemon's do: the spec relays that address here, so the
// page sees the production origin its CSP allows. Run: tsx e2e-csp/mockups-server.ts <repo dir> <port> <app origin>. It prints one JSON line
// (the session list and a card's list), then serves.
import { createServer } from 'node:http';
import { cardMockups, createMockupDates, createMockupKeys, sessionMockups } from '../../../packages/ledge/src/daemon/mockups';

const [dir, port, app] = process.argv.slice(2) as [string, string, string];
const keys = createMockupKeys({ port: () => 47831, allowOrigin: o => o === app });
const dates = createMockupDates();
const session = await sessionMockups({ cwd: dir }, [], { keys, dates });
const card = await cardMockups([{ ref: 'docs/mockups/ledge-csp-check.html', seat: 'dev@ledge-dev' }], () => [dir], { keys, dates, home: dir });
const server = createServer((req, res) => { if (!keys.serve(req, res)) { res.statusCode = 401; res.end(); } });
server.listen(Number(port), '127.0.0.1', () => { process.stdout.write(`${JSON.stringify({ session, card })}\n`); });
