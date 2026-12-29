import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ISLAND_PREFS } from '@ledge/protocol';
import { PassThrough } from 'node:stream';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { bridge } from '../src/cli/bridge.js';
import { readFrames, MAX_FRAME, PREAMBLE_MAX_BYTES, PREAMBLE_MAX_LINES } from '../src/transport/frames.js';
import { serveSsh, sshArgs } from '../src/transport/ssh.js';
import { startServer } from '../src/daemon/server.js';
import { Store } from '../src/daemon/store.js';
import type { Tmux } from '../src/tmux.js';
import { authHeaders, until } from './helpers.js';

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
async function wsServer() {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 }); await once(wss, 'listening');
  cleanup.push(() => new Promise<void>(r => { for (const ws of wss.clients) ws.terminate(); wss.close(() => r()); }));
  return { wss, port: (wss.address() as { port: number }).port };
}
/** A fake `ssh … ledge bridge`: a node child running `script`, with `out(frame)` writing one NDJSON frame and `keep()` holding it open. */
function remote(script: string): ChildProcessWithoutNullStreams {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const out=m=>console.log(JSON.stringify(m)); const keep=()=>setInterval(()=>{},1000); ${script}`]);
  cleanup.push(() => { child.kill('SIGKILL'); }); return child;
}
describe('SSH application transport', () => {
  it('uses a fixed application command with SSH aliases, never port forwarding or injected flags', () => {
    const args = sshArgs('my-other-server');
    expect(args).toContain('StrictHostKeyChecking=yes');
    expect(args.slice(-3)).toEqual(['--', 'my-other-server', "bash -lc 'exec ledge bridge'"]);
    expect(args).not.toContain('-L'); expect(args).not.toContain('-R');
    for (const alias of ['-oProxyCommand=evil', 'server; whoami', 'a\nb', 'user@host', 'a/../../b']) expect(() => sshArgs(alias)).toThrow();
  });
  it('reads fragmented UTF-8 frames and rejects unbounded or malformed input', () => {
    const input = new PassThrough(), got: unknown[] = [], errors: Error[] = [];
    const off = readFrames(input, m => got.push(m), e => errors.push(e));
    const bytes = Buffer.from('{"text":"é"}\n');
    input.write(bytes.subarray(0, 10)); input.write(bytes.subarray(10));
    expect(got).toEqual([{ text: 'é' }]);
    input.write('x'.repeat(MAX_FRAME + 1)); expect(errors[0]?.message).toContain('too large'); off();
  });
  it('exchanges validated daemon messages over stdin/stdout and exits on EOF', async () => {
    const { wss, port } = await wsServer();
    const got: unknown[] = [], input = new PassThrough(), output = new PassThrough();
    let text = ''; output.on('data', b => { text += String(b); });
    wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'snapshot', sessions: [] })); ws.on('message', b => got.push(JSON.parse(String(b)))); });
    const done = bridge({ input, output, port });
    await until(() => text.includes('snapshot'));
    input.write('{"type":"snapshot.request"}\n');
    await until(() => got.length === 1); expect(got).toEqual([{ type: 'snapshot.request' }]);
    input.end(); await done;
  });
  it('readFrames still stops on invalid JSON without the option, and keeps reading with it', () => {
    const input = new PassThrough(), got: unknown[] = [], errors: Error[] = [];
    readFrames(input, m => got.push(m), e => errors.push(e));
    input.write('not json\n{"a":1}\n');
    expect(got).toEqual([]); expect(errors).toHaveLength(1); expect(errors[0]).toBeInstanceOf(SyntaxError);
    const kept = new PassThrough(), seen: unknown[] = [], bad: string[] = [], fails: Error[] = [];
    readFrames(kept, m => seen.push(m), e => fails.push(e), { onBadLine: line => bad.push(line) });
    kept.write('not json\n{"a":1}\n');
    expect(bad).toEqual(['not json']); expect(seen).toEqual([{ a: 1 }]); expect(fails).toEqual([]);
    kept.write('x'.repeat(MAX_FRAME + 1)); expect(fails[0]?.message).toContain('too large');
  });
  it('bridge answers an unknown or unreadable client frame with an error, forwards nothing, and keeps going', async () => {
    const { wss, port } = await wsServer(), input = new PassThrough(), output = new PassThrough();
    const got: unknown[] = [], logged: string[] = []; let text = ''; output.on('data', b => { text += String(b); });
    wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'snapshot', sessions: [] })); ws.on('message', b => got.push(JSON.parse(String(b)))); });
    const done = bridge({ input, output, port, log: line => logged.push(line) });
    let settled = false; void done.then(() => { settled = true; }, () => { settled = true; });
    await until(() => text.includes('snapshot'));
    input.write('{"type":"future.thing","x":1}\n{"type":"future.thing"}\n{"type":"run-shell","command":"anything"}\nnot json\n{"type":"snapshot.request"}\n');
    await until(() => got.length === 1); expect(got).toEqual([{ type: 'snapshot.request' }]);
    const frames = text.trim().split('\n').map(l => JSON.parse(l) as { type: string; message?: string; request?: string; code?: string });
    const errors = frames.filter(f => f.type === 'error');
    expect(errors.map(e => e.request)).toEqual(['future.thing', 'future.thing', 'run-shell', undefined]);
    expect(errors[0]).toMatchObject({ code: 'invalid' }); expect(errors[0]?.message).toMatch(/^future\.thing : inconnu de Ledge \S+ sur \S+/);
    expect(errors[3]?.message).toMatch(/^\? : inconnu de Ledge/);
    expect(logged.filter(l => l.includes('future.thing'))).toHaveLength(1); expect(logged.filter(l => l.includes('"?"'))).toHaveLength(1);
    expect(settled).toBe(false);
    input.end(); await done;
  });
  it('bridge drops a daemon frame it does not know and keeps relaying, but stops on a malformed snapshot', async () => {
    const { wss, port } = await wsServer(), input = new PassThrough(), output = new PassThrough();
    const logged: string[] = []; let text = ''; output.on('data', b => { text += String(b); });
    wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'snapshot', sessions: [] })); ws.send(JSON.stringify({ type: 'future.event' })); ws.send('not json'); ws.send(JSON.stringify({ type: 'error', message: 'after' })); });
    const done = bridge({ input, output, port, log: line => logged.push(line) });
    await until(() => text.includes('after'));
    expect(text).not.toContain('future.event'); expect(logged.some(l => l.includes('future.event'))).toBe(true);
    input.end(); await done;
    const bad = await wsServer(), out2 = new PassThrough(); out2.resume();
    bad.wss.on('connection', ws => ws.send(JSON.stringify({ type: 'snapshot', sessions: 'nope' })));
    await expect(bridge({ input: new PassThrough(), output: out2, port: bad.port, log: () => {} })).rejects.toThrow();
  });
  it('relays the remote snapshot only, forwards commands, and kills its child when the front closes', async () => {
    const { wss, port } = await wsServer(); let child!: ChildProcessWithoutNullStreams;
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => {
      child = spawn(process.execPath, ['--input-type=module', '-e', `console.log(JSON.stringify({type:'snapshot',sessions:[]})); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')){const m=JSON.parse(l);console.log(JSON.stringify({type:'error',message:m.type}));}});`]);
      cleanup.push(() => { child.kill('SIGKILL'); }); return child;
    } }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length === 1); expect(got[0]).toMatchObject({ type: 'snapshot', sshAlias: 'server' });
    ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.length === 2); expect(got[1]?.message).toBe('snapshot.request');
    ws.close(); await until(() => child.exitCode !== null || child.signalCode !== null);
  });
  it('bridge drops the daemon machines and island frames and a front machines.set or island.set, carries projects and projects.set (#185), staying up', async () => {
    const { wss, port } = await wsServer(), input = new PassThrough(), output = new PassThrough();
    const got: unknown[] = []; let text = ''; output.on('data', b => { text += String(b); });
    wss.on('connection', ws => { ws.send(JSON.stringify({ type: 'snapshot', sessions: [] })); ws.send(JSON.stringify({ type: 'machines', machines: [{ id: 'local', label: 'Local' }] })); ws.send(JSON.stringify({ type: 'projects', projects: { projects: [], rules: [] } })); ws.send(JSON.stringify({ type: 'island', prefs: null })); ws.send(JSON.stringify({ type: 'error', message: 'after' })); ws.on('message', b => got.push(JSON.parse(String(b)))); });
    const done = bridge({ input, output, port });
    await until(() => text.includes('after'));
    expect(text.trim().split('\n').map(l => (JSON.parse(l) as { type: string }).type)).toEqual(['snapshot', 'projects', 'error']);
    input.write('{"type":"machines.set","machines":[{"id":"local","label":"Local"}]}\n{"type":"projects.set","projects":{"projects":[],"rules":[]}}\n{"type":"island.set","prefs":' + JSON.stringify(DEFAULT_ISLAND_PREFS) + '}\n{"type":"snapshot.request"}\n');
    await until(() => got.length === 2); expect(got).toEqual([{ type: 'projects.set', projects: { projects: [], rules: [] } }, { type: 'snapshot.request' }]);
    input.end(); await done;
  });
  it('serveSsh drops remote machines and island frames and a front machines.set or island.set, carries projects and projects.set (#185), link stays up', async () => {
    const { wss, port } = await wsServer(); let child!: ChildProcessWithoutNullStreams;
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => {
      child = spawn(process.execPath, ['--input-type=module', '-e', `console.log(JSON.stringify({type:'snapshot',sessions:[]})); console.log(JSON.stringify({type:'machines',machines:[{id:'local',label:'Local'}]})); console.log(JSON.stringify({type:'projects',projects:{projects:[],rules:[]}})); console.log(JSON.stringify({type:'island',prefs:null})); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')){const m=JSON.parse(l);console.log(JSON.stringify({type:'error',message:m.type}));}});`]);
      cleanup.push(() => { child.kill('SIGKILL'); }); return child;
    } }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length >= 2); expect(got.map(m => m.type)).toEqual(['snapshot', 'projects']);
    ws.send(JSON.stringify({ type: 'machines.set', machines: [{ id: 'local', label: 'Local' }] }));
    ws.send(JSON.stringify({ type: 'projects.set', projects: { projects: [], rules: [] } }));
    ws.send(JSON.stringify({ type: 'island.set', prefs: DEFAULT_ISLAND_PREFS }));
    ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.filter(m => m.type === 'error').length === 2);
    expect(got.filter(m => m.type === 'error').map(m => m.message)).toEqual(['projects.set', 'snapshot.request']);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
  it('bridge: this machine\'s browsers never cross it, either way, and its snapshot does not offer them', async () => {
    const { wss, port } = await wsServer(), input = new PassThrough(), output = new PassThrough();
    const got: unknown[] = []; let text = ''; output.on('data', b => { text += String(b); });
    const daemon = { version: '0.41.0', install: 'npm', systemd: true, browserLive: true };
    wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'snapshot', sessions: [], daemon }));
      ws.send(JSON.stringify({ type: 'browser.live', id: 's', state: 'live', tabs: 1, url: 'http://localhost/secret', title: 'Secret' }));
      ws.send(JSON.stringify({ type: 'browser.frame', id: 's', data: '/9j/x', at: '2026-11-03T16:00:00.000Z', live: true }));
      ws.send(JSON.stringify({ type: 'browser.enabled', rid: 'r', outcome: 'enabled' }));
      ws.send(JSON.stringify({ type: 'error', message: 'after' }));
      ws.on('message', b => got.push(JSON.parse(String(b))));
    });
    const done = bridge({ input, output, port });
    await until(() => text.includes('after'));
    expect(text).not.toContain('browser'); expect(text).not.toContain('secret');
    expect(JSON.parse(text.split('\n')[0]!)).toEqual({ type: 'snapshot', sessions: [], daemon: { version: '0.41.0', install: 'npm', systemd: true } });
    input.write('{"type":"browser.watch","id":"s"}\n{"type":"browser.unwatch","id":"s"}\n{"type":"browser.enable","rid":"r","confirmed":true}\n{"type":"snapshot.request"}\n');
    await until(() => got.length === 1); expect(got).toEqual([{ type: 'snapshot.request' }]);
    input.end(); await done;
  });
  // Taking the hand on the agent's page is this machine's only: neither way, and no capability offered.
  it('bridge: the hand on an agent\'s page never crosses it, either way, and its snapshot does not offer it', async () => {
    const { wss, port } = await wsServer(), input = new PassThrough(), output = new PassThrough();
    const got: unknown[] = []; let text = ''; output.on('data', b => { text += String(b); });
    wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'snapshot', sessions: [], daemon: { version: '0.92.0', install: 'npm', systemd: true, browserLive: true, browserHand: true } }));
      ws.send(JSON.stringify({ type: 'browser.hand', id: 's', holder: 'you' }));
      ws.send(JSON.stringify({ type: 'browser.dialog', id: 's', kind: 'confirm', message: 'secret question' }));
      ws.send(JSON.stringify({ type: 'error', message: 'after' }));
      ws.on('message', b => got.push(JSON.parse(String(b))));
    });
    const done = bridge({ input, output, port });
    await until(() => text.includes('after'));
    expect(text).not.toContain('browser'); expect(text).not.toContain('secret');
    input.write('{"type":"browser.take","id":"s"}\n{"type":"browser.input","id":"s","input":{"kind":"text","text":"secret-typed"}}\n{"type":"browser.dialog.answer","id":"s","accept":true}\n{"type":"browser.give","id":"s"}\n{"type":"snapshot.request"}\n');
    await until(() => got.length === 1); expect(got).toEqual([{ type: 'snapshot.request' }]);
    input.end(); await done;
  });
  it('serveSsh: the hand on a peer\'s page never reaches the front, and the front\'s hand never reaches the peer', async () => {
    const { wss, port } = await wsServer();
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => remote(`out({type:'snapshot',sessions:[],daemon:{version:'0.92.0',install:'npm',systemd:true,browserLive:true,browserHand:true}}); out({type:'browser.hand',id:'s',holder:'other'}); out({type:'browser.dialog',id:'s',kind:'alert',message:'secret'}); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')){const m=JSON.parse(l);out({type:'error',message:m.type});}}); keep();`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string; daemon?: Record<string, unknown> }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length >= 1);
    expect(got[0]!.daemon).not.toHaveProperty('browserHand');
    ws.send(JSON.stringify({ type: 'browser.take', id: 's' }));
    ws.send(JSON.stringify({ type: 'browser.input', id: 's', input: { kind: 'text', text: 'secret-typed' } }));
    ws.send(JSON.stringify({ type: 'browser.give', id: 's' }));
    ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.some(m => m.type === 'error'));
    expect(got.map(m => m.type)).toEqual(['snapshot', 'error']); expect(got[1]?.message).toBe('snapshot.request');
  });
  it('bridge: this machine\'s packs never cross it, either way, and its snapshot does not offer them', async () => {
    const { wss, port } = await wsServer(), input = new PassThrough(), output = new PassThrough();
    const got: unknown[] = []; let text = ''; output.on('data', b => { text += String(b); });
    wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'snapshot', sessions: [], daemon: { version: '0.88.0', install: 'npm', systemd: true, packs: true, packsFile: true, packsGallery: true } }));
      ws.send(JSON.stringify({ type: 'packs.listed', rid: 'r', dir: '/home/me/.ledge/packs', packs: [] }));
      ws.send(JSON.stringify({ type: 'packs.exported', rid: 'r', file: 'port.zip' }));
      ws.send(JSON.stringify({ type: 'packs.gallery.result', rid: 'r', packs: [] }));
      ws.send(JSON.stringify({ type: 'error', message: 'after' }));
      ws.on('message', b => got.push(JSON.parse(String(b))));
    });
    const done = bridge({ input, output, port });
    await until(() => text.includes('after'));
    expect(text).not.toContain('packs');
    input.write('{"type":"packs.list","rid":"r"}\n{"type":"packs.image","rid":"r","pack":"port","file":"boat.png"}\n{"type":"packs.upload","rid":"r","upload":"u","part":0,"data":"AA=="}\n{"type":"packs.remove","rid":"r","pack":"port"}\n{"type":"packs.gallery","rid":"r"}\n{"type":"packs.download","rid":"r","pack":"port"}\n{"type":"packs.preview","rid":"r","pack":"port","theme":"dark"}\n{"type":"snapshot.request"}\n');
    await until(() => got.length === 1); expect(got).toEqual([{ type: 'snapshot.request' }]);
    input.end(); await done;
  });
  it('serveSsh: a peer\'s packs never reach the front, the front\'s asks never reach the peer', async () => {
    const { wss, port } = await wsServer();
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => remote(`out({type:'snapshot',sessions:[],daemon:{version:'0.88.0',install:'npm',systemd:true,packs:true,packsFile:true,packsGallery:true}}); out({type:'packs.listed',rid:'r',dir:'/d',packs:[]}); out({type:'packs.installed',rid:'r',id:'port'}); out({type:'packs.gallery.result',rid:'r',packs:[]}); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n'))out({type:'error',message:JSON.parse(l).type})})`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string; daemon?: Record<string, unknown> }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length >= 1);
    expect(got[0]!.daemon).not.toHaveProperty('packs'); expect(got[0]!.daemon).not.toHaveProperty('packsFile'); expect(got[0]!.daemon).not.toHaveProperty('packsGallery');
    ws.send(JSON.stringify({ type: 'packs.list', rid: 'r' })); ws.send(JSON.stringify({ type: 'packs.export', rid: 'r', pack: 'port' })); ws.send(JSON.stringify({ type: 'packs.download', rid: 'r', pack: 'port' })); ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.some(m => m.type === 'error'));
    expect(got.map(m => m.type)).toEqual(['snapshot', 'error']); expect(got[1]?.message).toBe('snapshot.request');
  });
  it('serveSsh: the peer\'s browsers never reach the front, the front\'s browser messages never reach the peer', async () => {
    const { wss, port } = await wsServer();
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => remote(`out({type:'snapshot',sessions:[],daemon:{version:'0.41.0',install:'npm',systemd:true,browserLive:true}}); out({type:'browser.live',id:'s',state:'live',tabs:1,url:'http://localhost/secret'}); out({type:'browser.frame',id:'s',data:'/9j/x',at:'2026-11-03T16:00:00.000Z',live:true}); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')){const m=JSON.parse(l);out({type:'error',message:m.type});}}); keep();`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string; daemon?: Record<string, unknown> }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length >= 1);
    expect(got[0]).toMatchObject({ type: 'snapshot', sshAlias: 'server' }); expect(got[0]!.daemon).not.toHaveProperty('browserLive');
    ws.send(JSON.stringify({ type: 'browser.watch', id: 's' }));
    ws.send(JSON.stringify({ type: 'browser.enable', rid: 'r', confirmed: true }));
    ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.some(m => m.type === 'error'));
    expect(got.map(m => m.type)).toEqual(['snapshot', 'error']); expect(got[1]?.message).toBe('snapshot.request');
  });
  // Windows, 2026-12-24: once the agents' environment came at once, the front's `client.hello` reached the link before the remote's
  // snapshot and the link closed (« Remote Ledge is not ready »); before, the slow read had dropped it unseen.
  it('serveSsh keeps what the front sends before the remote is ready and writes it after the snapshot, in order', async () => {
    const { wss, port } = await wsServer();
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => remote(`setTimeout(()=>out({type:'snapshot',sessions:[]}),300); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')){const m=JSON.parse(l);out({type:'error',message:m.type});}}); keep();`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'client.hello', thread: [] })); ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.length === 3, 5_000);
    expect(got.map(m => m.message ?? m.type)).toEqual(['snapshot', 'client.hello', 'snapshot.request']);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
  it('the daemon\'s SSH route keeps what the front sends while the agents\' environment is read', async () => {
    let release!: () => void; const ready = new Promise<void>(r => { release = r; });
    const seen: string[] = [];
    const ssh: typeof serveSsh = (ws, alias, o) => serveSsh(ws, alias, { ...o, spawn: () => remote(`out({type:'snapshot',sessions:[]}); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')){const m=JSON.parse(l);out({type:'error',message:m.type});}}); keep();`) });
    const srv = await startServer({ store: new Store(), tmux: { setOption: async () => {} } as unknown as Tmux, port: 0, ssh, agentEnv: async () => { await ready; return process.env; } });
    cleanup.push(() => srv.close());
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ssh/server`, { headers: authHeaders() });
    ws.on('message', b => { const m = JSON.parse(String(b)) as { type: string; message?: string }; seen.push(m.message ?? m.type); }); cleanup.push(() => ws.terminate());
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'client.hello', thread: [] }));
    await new Promise(r => setTimeout(r, 50)); release();
    await until(() => seen.length === 2, 5_000);
    expect(seen).toEqual(['snapshot', 'client.hello']);
  });
  it('serveSsh drops a remote frame it does not know after the snapshot, logs it once, and stays OPEN', async () => {
    const { wss, port } = await wsServer(), logged: string[] = [];
    wss.on('connection', ws => serveSsh(ws, 'server', { log: line => logged.push(line), spawn: () => remote(`out({type:'snapshot',sessions:[]}); out({type:'future.thing'}); out({type:'future.thing',x:1}); console.log('not json'); out({type:'error',message:'after'}); keep();`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.some(m => m.message === 'after'));
    expect(got.map(m => m.type)).toEqual(['snapshot', 'error']);
    expect(logged.filter(l => l.includes('future.thing'))).toHaveLength(1);
    await new Promise(r => setTimeout(r, 40)); expect(ws.readyState).toBe(WebSocket.OPEN);
  });
  it('serveSsh passes over what the login shell prints before the snapshot (fish: « Now using Node … »), and relays the snapshot', async () => {
    const { wss, port } = await wsServer();
    wss.on('connection', ws => serveSsh(ws, 'server', { log: () => {}, spawn: () => remote(`console.log('Now using Node v24.20.0'); console.log('2026'); console.log(''); out({type:'snapshot',sessions:[]}); keep();`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length === 1);
    expect(got[0]).toMatchObject({ type: 'snapshot', sshAlias: 'server' }); expect(ws.readyState).toBe(WebSocket.OPEN);
  });
  it('serveSsh still stops on a frame other than the snapshot first, on more shell output than a login shell prints, and on a malformed snapshot later', async () => {
    const banner = (n: number, width = 10) => `for (let i = 0; i < ${n}; i++) console.log('banner '.padEnd(${width}, 'x'));`;
    for (const [script, says] of [
      [`out({type:'future.thing'}); out({type:'snapshot',sessions:[]}); keep();`, 'did not start the Ledge protocol'],
      [`${banner(PREAMBLE_MAX_LINES + 1)} out({type:'snapshot',sessions:[]}); keep();`, 'did not start the Ledge protocol'],
      [`${banner(3, PREAMBLE_MAX_BYTES)} out({type:'snapshot',sessions:[]}); keep();`, 'did not start the Ledge protocol'],
      [`out({type:'snapshot',sessions:[]}); out({type:'snapshot',sessions:'nope'}); keep();`, 'Remote Ledge']
    ] as const) {
      const { wss, port } = await wsServer();
      wss.on('connection', ws => serveSsh(ws, 'server', { log: () => {}, spawn: () => remote(script) }));
      const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string }[] = [];
      ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
      const [code] = await once(ws, 'close') as [number];
      expect(code).toBe(1011); expect(got.at(-1)).toMatchObject({ type: 'error' }); expect(got.at(-1)?.message).toContain(says);
    }
  });
  it('serveSsh answers a front frame it does not know with an error, writes nothing to the remote, and stays OPEN', async () => {
    const { wss, port } = await wsServer(), logged: string[] = [];
    wss.on('connection', ws => serveSsh(ws, 'server', { log: line => logged.push(line), spawn: () => remote(`out({type:'snapshot',sessions:[]}); process.stdin.setEncoding('utf8'); process.stdin.on('data',data=>{for(const l of data.trim().split('\\n')) out({type:'error',message:'echo:'+l});});`) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message?: string; request?: string; code?: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length === 1);
    ws.send(JSON.stringify({ type: 'future.thing' })); ws.send(JSON.stringify({ type: 'future.thing' })); ws.send('not json');
    ws.send(JSON.stringify({ type: 'snapshot.request' }));
    await until(() => got.some(m => m.message?.startsWith('echo:')));
    const refusals = got.filter(m => m.type === 'error' && !m.message?.startsWith('echo:'));
    expect(refusals.map(m => m.request)).toEqual(['future.thing', 'future.thing', undefined]);
    expect(refusals[0]).toMatchObject({ code: 'invalid' }); expect(refusals[0]?.message).toMatch(/^future\.thing : inconnu de Ledge \S+ sur \S+/);
    expect(got.filter(m => m.message?.startsWith('echo:')).map(m => m.message)).toEqual(['echo:{"type":"snapshot.request"}']);
    expect(logged.filter(l => l.includes('future.thing'))).toHaveLength(1);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
  it('reports a missing remote bridge without marking the host ready', async () => {
    const { wss, port } = await wsServer();
    wss.on('connection', ws => serveSsh(ws, 'server', { spawn: () => spawn(process.execPath, ['-e', 'console.error("ledge: command not found"); process.exit(127)']) }));
    const ws = new WebSocket(`ws://127.0.0.1:${port}`), got: { type: string; message: string }[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b))));
    await once(ws, 'close');
    expect(got).toHaveLength(1); expect(got[0]).toMatchObject({ type: 'error' }); expect(got[0]?.message).toContain('command not found');
  });
  it('isolates SSH peers from local broadcasts and applies origin and path validation', async () => {
    const tmux = { setOption: async () => {} } as unknown as Tmux;
    const called: string[] = [];
    const srv = await startServer({ store: new Store(), tmux, port: 0, ssh: (ws, alias) => { called.push(alias); ws.send(JSON.stringify({ type: 'snapshot', sessions: [] })); } });
    cleanup.push(() => srv.close());
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ssh/server`, { headers: authHeaders() }), got: unknown[] = [];
    ws.on('message', b => got.push(JSON.parse(String(b)))); cleanup.push(() => ws.terminate());
    await until(() => got.length === 1);
    srv.broadcast({ type: 'error', message: 'local-only' });
    await new Promise(r => setTimeout(r, 40)); expect(got).toEqual([{ type: 'snapshot', sessions: [] }]);
    expect(called).toEqual(['server']);
    for (const [path, origin] of [['/ssh/-flag', undefined], ['/ssh/server', 'https://evil.example']]) {
      const bad = new WebSocket(`ws://127.0.0.1:${srv.port}${path}`, { origin, headers: authHeaders() });
      await expect(once(bad, 'open')).rejects.toThrow('401');
    }
    expect(called).toEqual(['server']);
  });
});

// The SSH link from a native Windows PC runs Windows' own OpenSSH (ssh.exe): it must take every option the link passes.
// `ssh -G` parses them and prints the result without connecting; an empty config keeps the user's out of it.
describe('the SSH link and the local OpenSSH', () => {
  const hasSsh = spawnSync('ssh', ['-V'], { encoding: 'utf8' }).error === undefined;
  it.skipIf(!hasSsh)('takes every option sshArgs gives (ssh.exe on Windows, ssh elsewhere)', () => {
    const empty = join(mkdtempSync(join(tmpdir(), 'ledge-ssh-')), 'config'); writeFileSync(empty, '');
    const r = spawnSync('ssh', ['-G', '-F', empty, ...sshArgs('vm-dev')], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    for (const line of ['hostname vm-dev', 'batchmode yes', 'connecttimeout 15', 'serveraliveinterval 15', 'serveralivecountmax 3']) expect(r.stdout.split(/\r?\n/)).toContain(line);
    expect(r.stdout).toMatch(/^stricthostkeychecking (?:true|yes)$/m);
  });
});
