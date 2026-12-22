import type { ControlProcess } from '../mobile/terminal.js';

/**
 * What tmux's control mode (`tmux -C`) gives Desktop's terminals, the phone's and the asides, spoken by a ConPTY pane
 * (Windows, no tmux): the commands `term/pane.ts` and `daemon/aside.ts` send, and the notifications they read
 * (`%output`, `%layout-change`, `%exit`), parsed there by `ControlParser`. Those modules stay as they are on Linux; only
 * this side knows it is not tmux. A command outside that set answers `%error`, as tmux does for one it refuses.
 */

/** What one pane offers its control client. */
export interface ControlPane {
  /** The pane's id as tmux writes it, `%<n>`. */
  id: string;
  /** Runs `job` once everything the pane wrote so far is on its screen: what it reads then is that screen. */
  settled(job: () => void): void;
  cols(): number;
  rows(): number;
  /** `capture-pane -p [-e] -S -<history>`: up to `history` lines above the screen, then every row of the screen. */
  capture(history: number, styled: boolean): string[];
  /** `#{name}` of a format, or undefined for one this pane does not know. */
  format(name: string): string | undefined;
  option(name: string): string | null;
  setOption(name: string, value: string | null): void;
  resize(cols: number, rows: number): void;
  /** Bytes typed into the pane, in order with what other writers type. */
  write(bytes: Buffer): void;
  /** Output once it is on the screen, a resize, then the pane's end. Returns the unsubscribe. */
  watch(sink: { output(data: string): void; resized(cols: number, rows: number): void; end(): void }): () => void;
}

/** tmux's escaping of `%output`: a byte under a space, and the backslash, as `\ooo`. */
export function escapeOutput(data: string): string {
  const b = Buffer.from(data, 'utf8');
  const out: number[] = [];
  for (const c of b) {
    if (c < 0x20 || c === 0x5c) out.push(0x5c, 0x30 + (c >> 6), 0x30 + ((c >> 3) & 7), 0x30 + (c & 7));
    else out.push(c);
  }
  return Buffer.from(out).toString('latin1');
}

/** A command line split as tmux's parser does for what Ledge sends: words, and single-quoted strings kept whole. */
export function words(line: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false, any = false;
  for (const ch of line) {
    if (quoted) { if (ch === "'") quoted = false; else cur += ch; continue; }
    if (ch === "'") { quoted = true; any = true; continue; }
    if (ch === ' ' || ch === '\t') { if (any || cur) out.push(cur); cur = ''; any = false; continue; }
    cur += ch;
  }
  if (any || cur) out.push(cur);
  return out;
}

/** The flags and positional words of a command, `-x value` for the flags in `withValue`. */
function argsOf(argv: string[], withValue: string): { flags: Map<string, string | true>; rest: string[] } {
  const flags = new Map<string, string | true>();
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (/^-[A-Za-z]+$/.test(a)) {
      for (const f of a.slice(1)) {
        if (withValue.includes(f) && i + 1 < argv.length) { flags.set(f, argv[++i]!); break; }
        flags.set(f, true);
      }
    } else rest.push(a);
  }
  return { flags, rest };
}

const DIMS = (s: string | true | undefined) => (typeof s === 'string' && /^\d{1,5}$/.test(s) ? Number(s) : null);

/**
 * One control client on `pane` (null: the session is gone), as `tmux -C attach` would be: commands are lines written to
 * it, its answers and notifications come out of `onData`. Commands written together are answered together, from one
 * settled screen: a capture and the `display-message` after it see the same pane, as tmux runs them before reading the
 * pane again. Output after a reply was not on the screen that reply captured.
 */
export function controlClient(pane: ControlPane | null): ControlProcess {
  const datas: Array<(chunk: Buffer) => void> = [];
  const exits: Array<() => void> = [];
  let n = 0, exited = false, pending: string[] = [], partial = '', scheduled = false;
  /** What came out before anyone listened (the pane host hands the stream over after its answer): given to the first. */
  let early: Buffer[] = [];
  const emit = (text: string) => {
    if (exited) return;
    const b = Buffer.from(text, 'latin1');
    if (!datas.length) { early.push(b); return; }
    for (const f of datas) f(b);
  };
  const block = (ok: boolean, lines: string[]) => {
    const tail = `${Math.floor(Date.now() / 1000)} ${++n} 1`;
    emit(`%begin ${tail}\n${lines.map(l => Buffer.from(l, 'utf8').toString('latin1') + '\n').join('')}%${ok ? 'end' : 'error'} ${tail}\n`);
  };
  const exit = () => {
    if (exited) return;
    emit('%exit\n');
    exited = true;
    unwatch?.();
    for (const f of exits) f();
  };

  /** One command, answered now (the screen settled). */
  const run = (line: string): void => {
    const argv = words(line);
    const cmd = argv.shift() ?? '';
    if (!pane) return block(false, ['no current session']);
    switch (cmd) {
      case 'capture-pane': {
        const { flags } = argsOf(argv, 'StE');
        const s = flags.get('S');
        const history = typeof s === 'string' && /^-\d+$/.test(s) ? Number(s.slice(1)) : 0;
        return block(true, pane.capture(history, flags.has('e')));
      }
      case 'display-message': {
        const { flags, rest } = argsOf(argv, 't');
        if (!flags.has('p')) return block(true, []);
        let unknown = false;
        const text = (rest[0] ?? '').replace(/#\{([a-z_]+)\}/g, (_, k: string) => { const v = pane.format(k); if (v === undefined) unknown = true; return v ?? ''; });
        return unknown ? block(false, ['unknown format']) : block(true, [text]);
      }
      case 'show-options': {
        const { rest } = argsOf(argv, 't');
        const name = rest[0];
        const v = name ? pane.option(name) : null;
        return block(true, v === null ? [] : [`${name} ${v}`]);
      }
      case 'set-option': {
        const { flags, rest } = argsOf(argv, 't');
        const [name, value] = rest;
        if (!name) return block(false, ['no option']);
        pane.setOption(name, flags.has('u') ? null : value ?? null);
        return block(true, []);
      }
      case 'resize-window': {
        const { flags } = argsOf(argv, 'xyt');
        const cols = DIMS(flags.get('x')), rows = DIMS(flags.get('y'));
        if (!cols || !rows) return block(false, ['bad size']);
        pane.resize(cols, rows);
        return block(true, []);
      }
      case 'send-keys': {
        const { flags, rest } = argsOf(argv, 't');
        if (!flags.has('H') || rest.some(h => !/^[0-9a-f]{2}$/i.test(h))) return block(false, ['only -H']);
        pane.write(Buffer.from(rest.map(h => parseInt(h, 16))));
        return block(true, []);
      }
      // Flow control: the pane's output is not held back here, the watcher drops what it does not want.
      case 'refresh-client': return block(true, []);
      // tmux's paste buffers: a ConPTY pane has none.
      case 'list-buffers': return block(true, []);
      default: return block(false, [`unknown command: ${cmd}`]);
    }
  };

  const flush = () => {
    scheduled = false;
    const lines = pending; pending = [];
    if (!pane) { for (const l of lines) run(l); return; }
    pane.settled(() => { for (const l of lines) if (!exited) run(l); });
  };

  let unwatch: (() => void) | undefined;
  // `tmux -C attach`'s own reply comes first, as openControl expects; then the pane's notifications.
  queueMicrotask(() => {
    block(!!pane, pane ? [] : ['no current session']);
    if (!pane) return exit();
    unwatch = pane.watch({
      output: d => emit(`%output ${pane.id} ${escapeOutput(d)}\n`),
      resized: (c, r) => emit(`%layout-change @0 0000,${c}x${r},0,0,0 0000,${c}x${r},0,0,0 *\n`),
      end: exit
    });
  });

  return {
    write(text) {
      if (exited) return;
      partial += text;
      let i: number;
      while ((i = partial.indexOf('\n')) >= 0) { const l = partial.slice(0, i).replace(/\r$/, ''); partial = partial.slice(i + 1); if (l) pending.push(l); }
      if (pending.length && !scheduled) { scheduled = true; queueMicrotask(flush); }
    },
    kill() { if (exited) return; exited = true; unwatch?.(); for (const f of exits) f(); },
    onData(fn) { datas.push(fn); const e = early; early = []; for (const b of e) fn(b); },
    onExit(fn) { if (exited) fn(); else exits.push(fn); }
  };
}
