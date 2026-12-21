import { hasPaste, pastedParts, pasteFolds, PASTE_FOLD_SHOW, promptOneLine, remoteAddress, type AttachmentRef, type RigRow, type ShellItem, type ThreadItem, type ToolItem } from '@ledge/protocol';
import { OPEN_TURNS, turns, type Turn } from '@ledge/ui/thread/turns';
import { rawTarget, SPINNER } from '@ledge/ui/thread/tools';
import type { Glyphs } from '../glyphs.js';
import type { Messages } from '../i18n/lang.js';
import { C, tone, type Tone } from '../theme.js';
import { cut, pad, row, wrapSegs, type Line, type Seg } from './cells.js';
import { markdownLines } from './markdown.js';
import { clock, oneLine, took } from './time.js';
import { foldedNotices, foldsAway, rawBox, replyOf, rigLines, rigOf, type Peer, type RigItem } from './rigLines.js';

export type { Seg, Line } from './cells.js';

/** One line for an attached image, to open with `key` (« o », « alt+o »): `  ▣ capture 1440×900 · 212 Ko · o ouvrir dans la visionneuse`. */
export function imageLine(ref: AttachmentRef, t: Messages, key: string): Line {
  return [{ text: `  ▣ ${t.images.capture} ${ref.width}×${ref.height} · ${t.images.size(ref.bytes)} · ${t.images.open(key)}`, color: C.faint }];
}

/** The most diff lines shown under one file. */
export const DIFF_MAX = 30;
/** The most lines an element of the thread takes, folded: then « … +n » (space unfolds them all). */
export const CAP = { tool: 3, error: 3, message: 3, notice: 2, permission: 3, helper: 2 } as const;
/** The cells a running action's time takes, « 10 min 00 » included, so that it ticking never moves the rest. */
const LIVE_PAD = 9;
/** A session as a thread line names it: its name in bold, and when it is on another machine (`PC:Nova`, #81) the machine after it,
 *  dim: « Nova (PC) ». A local one keeps its bare name. */
export function whoSegs(address: string): Seg[] {
  const remote = remoteAddress(address);
  return remote ? [{ text: remote.name, color: C.fg, bold: true }, { text: ` (${remote.machine})`, color: C.dim }] : [{ text: address, color: C.fg, bold: true }];
}

/** `text` cut into lines of at most `width` cells, at spaces when it can; its own newlines kept. */
export function wrap(text: string, width: number): string[] {
  return wrapSegs([{ text: text.replace(/\r/g, '') }], Math.max(10, width)).map(l => l.map(s => s.text).join(''));
}

/** Lines added and removed by a unified diff (its headers left out). */
export function diffCount(diff: string | undefined): { add: number; del: number } {
  let add = 0, del = 0;
  for (const l of (diff ?? '').split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) add++; else if (l.startsWith('-')) del++;
  }
  return { add, del };
}

/** The spinner's frame at `now`: what `ui/Lines.tsx` draws again, alone, each second. */
export const spin = (now: number): string => SPINNER[Math.floor(now / 1000) % SPINNER.length]!;

function toolLines(it: ToolItem, o: Opts): Line[] {
  const { t, g, width } = o, now = o.now ?? Date.now();
  const status: Seg = it.status === 'success' ? { text: g.ok, color: C.green } : it.status === 'failed' ? { text: g.fail, color: C.red }
    : it.status === 'running' ? (o.ascii ? { text: g.live, color: C.blue } : { text: spin(now), color: C.blue, live: { spin: true } }) : { text: '·', color: C.faint };
  const counts = it.files.reduce((a, f) => { const n = diffCount(f.diff); return { add: a.add + n.add, del: a.del + n.del }; }, { add: 0, del: 0 });
  const meta: Line = [];
  if (counts.add || counts.del) meta.push({ text: `+${counts.add}`, color: C.green }, { text: ' ' }, { text: `−${counts.del}`, color: C.red });
  if (it.durationMs !== undefined) meta.push(...(meta.length ? [pad(2)] : []), { text: took(it.durationMs, t.time.decimal).padStart(5), color: C.faint });
  else if (it.status === 'running') {
    const since = Date.parse(it.at);
    meta.push(...(meta.length ? [pad(2)] : []), { text: took(Math.max(0, now - since), t.time.decimal).padStart(LIVE_PAD), color: C.blue, live: { since, pad: LIVE_PAD } });
  }
  const out = row([pad(2), status, { text: ` ${it.tool.padEnd(6)} `, color: C.dim }], [{ text: rawTarget(it), color: C.fg }], meta, width, { max: o.cap(CAP.tool), more: more() });
  if (it.status === 'failed' && it.error) out.push(...row([pad(6)], [{ text: oneLine(it.error), color: C.red }], null, width, { max: o.cap(CAP.error), more: more() }));
  if (o.diffs) for (const f of it.files) {
    const lines = (f.diff ?? '').split('\n').filter(l => l && !l.startsWith('+++') && !l.startsWith('---'));
    // Each diff line wrapped; what goes on below it marked « ↪ ».
    for (const l of lines.slice(0, DIFF_MAX)) wrapSegs([{ text: l, color: l.startsWith('+') ? C.green : l.startsWith('-') ? C.red : C.faint }], width - 10, width - 8)
      .forEach((x, k) => out.push([{ text: `      ${g.bar} `, color: C.faint }, ...(k ? [{ text: `${g.cont} `, color: C.faint }] : []), ...x]));
    if (lines.length > DIFF_MAX) out.push([{ text: `      ${g.bar} ${g.ellipsis} ${lines.length - DIFF_MAX}`, color: C.faint }]);
  }
  for (const r of it.images ?? []) out.push(imageLine(r, t, 'o'));
  return out;
}

/** Read at each call: the palette changes with the theme. */
const more = (): Seg => ({ text: ' …', color: C.faint });

/** The field is in the harness's shell mode: a draft starting with `!`, to Claude Code or Codex, with no request open (as
 *  Desktop's field). The text goes as typed; the harness runs it without the model. */
export function shellDraft(s: { tool: string; pending?: unknown }, draft: string): boolean {
  return (s.tool === 'claude' || s.tool === 'codex') && !s.pending && draft.startsWith('!');
}

/** The output lines a shell card shows folded: its last ones, since the end of an output (an error, a total) is what counts. */
export const SHELL_TAIL = 8;

/**
 * A `!` command the person ran (docs/mockups/ledge-shell-mode-phone-tui.md §2): « Vous hh:mm shell », `$ command` with its
 * time on the right (and Codex's exit code when it failed: Claude Code tells none), then its output under a rule, its last
 * SHELL_TAIL lines unless unfolded, stderr in red, a long line going on under ↪.
 */
function shellLines(it: ShellItem, o: Opts): Line[] {
  const { t, g, width } = o, now = o.now ?? Date.now(), s = t.session.shell;
  const meta: Line = [];
  if (it.exitCode !== undefined && it.exitCode !== 0) meta.push({ text: s.exit(it.exitCode), color: C.red });
  if (it.status === 'running') {
    const since = Date.parse(it.at);
    meta.push(...(meta.length ? [pad(2)] : []), o.ascii ? { text: g.live, color: C.blue } : { text: spin(now), color: C.blue, live: { spin: true } },
      { text: took(Math.max(0, now - since), t.time.decimal).padStart(LIVE_PAD), color: C.blue, live: { since, pad: LIVE_PAD } });
  } else if (it.durationMs !== undefined) meta.push(...(meta.length ? [pad(2)] : []), { text: took(it.durationMs, t.time.decimal).padStart(5), color: C.faint });
  const out: Line[] = [
    [{ text: t.session.you, color: C.coral, bold: true }, { text: `  ${clock(it.at)}`, color: C.faint }, { text: `  ${s.tag}`, color: C.blue }],
    ...row([pad(2), { text: '$ ', color: C.blue }], [{ text: it.command, color: C.fg }], meta, width, { indent: 4 })
  ];
  const rule: Seg = { text: `  ${g.bar} `, color: C.faint };
  if (it.status === 'running') return [...out, [rule, o.ascii ? { text: g.live, color: C.blue } : { text: spin(now), color: C.blue, live: { spin: true } }, { text: ` ${s.running}`, color: C.faint }]];
  const said = [...(it.output ? it.output.split('\n').map(text => ({ text, color: C.dim })) : []), ...(it.stderr ? it.stderr.split('\n').map(text => ({ text, color: C.red })) : [])];
  if (said.length === 0) return [...out, [rule, { text: s.empty, color: C.faint }]];
  const keep = o.cap(SHELL_TAIL);
  if (said.length > keep) out.push([rule, { text: `${g.ellipsis} ${s.above(said.length - keep)}`, color: C.faint }]);
  for (const l of said.slice(-keep)) {
    if (!l.text.trim()) { out.push([{ ...rule, text: `  ${g.bar}` }]); continue; }
    wrapSegs([{ text: l.text.replace(/\r/g, ''), color: l.color }], width - 6, width - 4).forEach((x, k) => out.push([rule, ...(k ? [{ text: `${g.cont} `, color: C.faint }] : []), ...x]));
  }
  return out;
}

/**
 * A prompt holding what the person pasted (docs/mockups/ledge-pasted-text.md §2): the typed words as Markdown, each paste
 * under a coral « │ » rule headed « collé · N lignes », its lines as they are (a `#` stays a character), a long line going on
 * under ↪; a paste past 8 lines or 800 characters shows its first PASTE_FOLD_SHOW lines unless unfolded.
 */
function pastedPromptLines(text: string, o: Opts): Line[] {
  const { t, g, width } = o, p = t.session.pasted;
  const rule: Seg = { text: `  ${g.bar} `, color: C.coral };
  return pastedParts(text).flatMap((part): Line[] => {
    if (part.kind === 'typed') return markdownLines(part.text, { width: width - 2, g, color: C.fg }).map(l => [pad(2), ...l]);
    const all = part.text.replace(/\r/g, '').split('\n');
    const shown = pasteFolds(part) ? all.slice(0, o.cap(PASTE_FOLD_SHOW)) : all;
    // A prompt that is only a blank paste: the rule and « collé · vide » alone (docs/mockups/ledge-pasted-text.md §5 bis); one
    // cut before any line, « collé » alone, its length unknown.
    if (part.lines === 0) return [[rule, { text: part.cut ? p.cut : p.empty, color: C.faint }]];
    const out: Line[] = [[rule, { text: part.cut ? p.cut : p.tag(part.lines), color: C.faint }]];
    for (const l of shown) {
      if (!l.trim()) { out.push([{ ...rule, text: `  ${g.bar}` }]); continue; }
      wrapSegs([{ text: l, color: C.dim }], width - 6, width - 4).forEach((x, k) => out.push([rule, ...(k ? [{ text: `${g.cont} `, color: C.faint }] : []), ...x]));
    }
    if (shown.length < all.length) out.push([rule, { text: `${g.ellipsis} ${p.more(all.length - shown.length)}`, color: C.faint }]);
    return out;
  });
}

/** A prompt on one line (a folded exchange): each paste as « [collé · N lignes] », never its tags. */
const promptLine = (text: string, t: Messages): string =>
  oneLine(hasPaste(text) ? promptOneLine(text, (n, cut) => (cut ? t.session.pasted.cut : n ? t.session.pasted.tag(n) : t.session.pasted.empty)) : text);

/** `now` only for the line's first value: a running action's spinner and time then tick in `ui/Lines.tsx`. */
/** `peer`: the Ledge session of a thread item's `peer` (an OpenRig sender's name, the reply `r` gives); `raws`: the OpenRig
 *  elements whose raw is open (key b). */
interface Opts { t: Messages; g: Glyphs; now?: number; width: number; diffs: boolean; ascii?: boolean; cap(n: number): number;
  peer?(id: string): Peer | undefined; raws?: ReadonlySet<string>;
  /** A queue row's state as last read, and a seat's Ledge name (OpenRig's task cards). */
  row?(qitem: string): RigRow | undefined; seat?(address: string): string | undefined }

/** Each text's lines, by item: the thread is drawn again at each change, and the store keeps the items that did not change.
 *  Past 500 texts the parser's own cache goes round and would parse them all again. */
const bodies = new WeakMap<ThreadItem, { width: number; g: Glyphs; tone: Tone; lines: Line[] }>();

function itemLines(it: ThreadItem, o: Opts): Line[] {
  const { t, g, width } = o;
  const body = (text: string, color: string) => {
    const was = bodies.get(it);
    if (was && was.width === width && was.g === g && was.tone === tone()) return was.lines;
    const lines = markdownLines(text, { width: width - 2, g, color }).map(l => [pad(2), ...l]);
    bodies.set(it, { width, g, tone: tone(), lines });
    return lines;
  };
  const rig = rigOf(it);
  if (rig) return rigLines(rig, o);
  const message = (head: Line, text: string, meta: Line | null) => row([pad(2), { text: `${g.message} `, color: C.violet }, ...head, pad(2)], [{ text: `« ${oneLine(text)} »`, color: C.dim }], meta, width, { indent: 4, max: o.cap(CAP.message), more: more() });
  switch (it.kind) {
    case 'prompt': return [[{ text: t.session.you, color: C.coral, bold: true }, { text: `  ${clock(it.at)}`, color: C.faint }],
      ...(hasPaste(it.text) ? pastedPromptLines(it.text, o) : body(it.text, C.fg)), ...(it.images ?? []).map(r => imageLine(r, t, 'o'))];
    case 'message': return body(it.text, C.dim);
    case 'reply': return body(it.text, C.fg);
    case 'tool': return toolLines(it, o);
    case 'shell': return shellLines(it, o);
    case 'permission':
      return row([pad(2), { text: g.approval, color: C.red }, { text: ` ${it.tool.padEnd(6)} `, color: C.dim }], [{ text: oneLine(it.text), color: C.fg }],
        it.decision ? [{ text: `${g.arrow} ${it.toAuto && it.decision === 'accept' ? t.session.decisionAuto : t.session.decision[it.decision]}`, color: C.faint }] : null, width, { max: o.cap(CAP.permission), more: more() });
    case 'helper':
      return row([{ text: `  ${g.helper} `, color: C.violet }], [{ text: it.agentType ? `${it.agentType} ` : '', color: C.dim }, { text: oneLine(it.task), color: C.violet }],
        [{ text: it.state === 'working' ? t.state.working : t.session.helperDone, color: C.faint }], width, { indent: 4, max: o.cap(CAP.helper), more: more() });
    case 'sent': {
      // A send its daemon keeps while the other machine is down (#81): « … en attente : VM n'est pas joignable ».
      if (it.status === 'sending' && it.held?.why === 'down')
        return message([{ text: `${t.session.sentTo} `, color: C.dim }, ...whoSegs(it.to)], it.summary ?? it.text, [{ text: `… ${t.session.held(it.held.machine)}`, color: C.faint }]);
      const status = it.status === 'read' ? `${g.ok}${g.ok} ` : it.status === 'delivered' ? `${g.ok} ` : '';
      return message([{ text: `${t.session.sentTo} `, color: C.dim }, ...whoSegs(it.to)], it.summary ?? it.text,
        [{ text: `${status}${t.session.sent[it.status]}`, color: it.status === 'failed' ? C.red : it.status === 'sending' ? C.faint : C.green }]);
    }
    case 'received': return message([{ text: `${t.session.receivedFrom} `, color: C.dim }, ...whoSegs(it.from)], it.text, null);
    // A task the session handed over (#92): its plain line says to whom; the summary alone is the title.
    // « Rattacher à Ledge »: the moment it came under Ledge, a dated rule across the thread (docs/mockups/ledge-rattacher.html s9 D).
    case 'notice': if (it.adopted) return [[{ text: `── ${it.adopted === 'pane' ? t.adopt.markPane : t.adopt.markResume} · ${clock(it.at)} ──`, color: C.dim }]];
      // An expired send whose wait an older daemon did not say keeps today's line and its reason, which says it.
      if (it.dropped && (it.task ? it.dropped.code === 'task_expired' : it.dropped.code !== 'task_expired') && (it.dropped.code !== 'expired' || it.dropped.days !== undefined)) {
        // A send to another machine given up before it arrived, or a task whose result expired there (#81): a warning line.
        const d = it.dropped;
        const remote = remoteAddress(d.address);
        const to = remote ? `${remote.name} (${remote.machine})` : d.address;
        const said = d.code === 'task_expired' ? t.session.taskExpired(it.task ?? '', d.machine) : t.session.dropped[d.code](to, d.machine, d.days ?? 0);
        return row([{ text: '  · ', color: C.yellow }], [{ text: said, color: C.yellow }], null, width, { max: o.cap(CAP.notice), more: more() });
      }
      {
        // A task from a session on another machine says whose it is: « Tâche de Nova (PC) · t-41 … » (mockup ledge-cross-machine, scenario 3).
        const from = it.task && !it.outgoing && it.name && remoteAddress(it.name) ? `${t.session.taskFrom} ${remoteAddress(it.name)!.name} (${remoteAddress(it.name)!.machine}) · ` : '';
        return row([{ text: '  · ', color: C.faint }], [{ text: `${from}${oneLine(it.outgoing ? it.text : it.summary ?? it.text)}`, color: C.faint }], null, width, { max: o.cap(CAP.notice), more: more() });
      }
  }
}

/** One folded turn: when it started, what was asked, how many actions and files, how it ended. */
export function foldedLine(turn: Turn, o: Pick<Opts, 't' | 'g'>): Line {
  const tools = turn.items.filter((i): i is ToolItem => i.kind === 'tool');
  const files = new Set(tools.flatMap(i => i.status === 'success' ? i.files.map(f => f.path) : []));
  const parts = [turn.prompt ? promptLine(turn.prompt.text, o.t) : '', o.t.session.actions(tools.length), ...(files.size ? [o.t.session.files(files.size)] : []), ...(turn.reply ? [oneLine(turn.reply.text)] : [])].filter(Boolean);
  return [{ text: `${o.g.folded} ${clock(turn.prompt?.at ?? turn.items[0]?.at ?? new Date(0).toISOString())}  `, color: C.faint }, { text: parts.join(' · '), color: C.faint }];
}

/** An OpenRig element of the thread (docs/mockups/openrig-messages): what key b shows (its raw, or its packet's), and the reply
 *  key r gives on a received message whose sender has a Ledge session. */
export type RigElement = { raw: string; title: string; reply?: { peer: Peer; text: string } };
/** `heads`: each OpenRig element's first line, where its selection mark goes (`markRig`). */
/** `cards`: the row each OpenRig task card is about, by its key (the rows to read while the card is in view). */
/** `remote`: the address of each message received from a session on another machine, by its key: selected like an OpenRig element,
 *  it puts its sender's address at the head of the bar (mockup ledge-cross-machine, scenario 3). */
export type ThreadView = { lines: Line[]; keys: string[]; turns: Map<string, string>; rig: Map<string, RigElement>; heads: Map<string, number>; cards: Map<string, string>; remote: Map<string, string> };

/** The rows of the task cards with a line between `top` and `bottom` (line indexes), once each. */
export function cardsInView(v: Pick<ThreadView, 'keys' | 'cards'>, top: number, bottom: number): string[] {
  const out = new Set<string>();
  for (let i = Math.max(0, top); i <= Math.min(bottom, v.keys.length - 1); i++) { const q = v.cards.get(v.keys[i]!); if (q) out.add(q); }
  return [...out];
}

/** The cells OpenRig's elements keep at their left for the selection mark, so that nothing moves when it moves. */
export const GUTTER = 2;
const gutter = (l: Line[]): Line[] => l.map(x => [pad(GUTTER), ...x]);

/** The thread's lines with the selected OpenRig element marked: ▸ in coral, in its reserved cells, on its first line. */
export function markRig(v: Pick<ThreadView, 'lines' | 'heads'>, key: string | undefined, g: Glyphs): Line[] {
  const at = key === undefined ? undefined : v.heads.get(key);
  if (at === undefined) return v.lines;
  const lines = v.lines.slice();
  lines[at] = [{ text: `${g.next} `, color: C.coral }, ...lines[at]!.slice(1)];
  return lines;
}

/** The raw b shows for an item: its own, or the joined raws of the blocks pasted with it (`rig.packet`), in their order. */
function rawOf(it: RigItem, packets: Map<string, RigItem[]>, t: Messages): { raw: string; title: string } {
  const p = it.rig.packet ? packets.get(it.rig.packet.id) : undefined;
  if (!p || p.length < 2) return { raw: it.rig.raw, title: t.session.raw };
  return { raw: p.map(x => x.rig.raw).join('\n\n'), title: t.session.rawMany(p.length) };
}

/** The session's main thread as lines, each with the item it shows (what a scroll stays on), and each item's turn (its first
 *  item's key: the folded turn's line). Past turns folded unless unfolded, the last OPEN_TURNS in full. Each element wraps at the
 *  real width, up to its ceiling unless unfolded. OpenRig's cards stand apart by a blank line; its notices in a row fold on
 *  one line (unless unfolded), a stuck sweep left out. */
export function threadView(items: ThreadItem[], o: Omit<Opts, 'cap'> & { unfolded: boolean }): ThreadView {
  const all = turns(items);
  const lines: Line[] = [], keys: string[] = [], turnOf = new Map<string, string>(), rig = new Map<string, RigElement>(), heads = new Map<string, number>(), cards = new Map<string, string>(), remote = new Map<string, string>();
  const opts: Opts = { ...o, cap: n => (o.unfolded ? Infinity : n) };
  // OpenRig's elements drawn in the width less their gutter.
  const inner: Opts = { ...opts, width: o.width - GUTTER };
  const push = (key: string, l: Line[]) => { for (const x of l) { lines.push(x); keys.push(key); } };
  const packets = new Map<string, RigItem[]>();
  for (const it of items) { const r = rigOf(it); if (r?.rig.packet) packets.set(r.rig.packet.id, [...(packets.get(r.rig.packet.id) ?? []), r]); }
  for (const p of packets.values()) p.sort((a, b) => a.rig.packet!.index - b.rig.packet!.index);
  const blank = (l: Line | undefined) => !l || l.every(x => !x.text.trim());
  all.forEach((turn, i) => {
    const recent = i >= all.length - OPEN_TURNS;
    const first = turn.prompt?.id ?? turn.items[0]?.id ?? String(i);
    for (const it of turn.items) turnOf.set(it.id, first);
    if (!recent && !o.unfolded) { push(first, [cut(foldedLine(turn, o), o.width)]); return; }
    if (lines.length) push(first, [[{ text: '' }]]);
    let gap = false;
    for (let k = 0; k < turn.items.length; k++) {
      const it = turn.items[k]!, r = rigOf(it);
      const card = !!r && (r.kind !== 'notice' || r.rig.kind === 'handoff' || r.rig.kind === 'unreadable');
      // A card, and what follows one, stand apart by a blank line (never two, never at the turn's top).
      if ((card || gap) && lines.length && !blank(lines[lines.length - 1])) push(it.id, [[{ text: '' }]]);
      gap = card;
      if (r && foldsAway(it) && !o.unfolded) {
        let end = k;
        while (end + 1 < turn.items.length && foldsAway(turn.items[end + 1]!)) end++;
        if (end > k) {
          const run = turn.items.slice(k, end + 1).map(x => rigOf(x)!);
          heads.set(it.id, lines.length);
          push(it.id, gutter([foldedNotices(run, inner)]));
          const raw = run.map(x => x.rig.raw).join('\n\n');
          rig.set(it.id, { raw, title: o.t.session.rawMany(run.length) });
          if (o.raws?.has(it.id)) push(it.id, gutter(rawBox(raw, o.t.session.rawMany(run.length), inner)));
          k = end;
          continue;
        }
      }
      if (!r) {
        if (it.kind === 'received' && remoteAddress(it.from)) { heads.set(it.id, lines.length); remote.set(it.id, it.from); }
        push(it.id, itemLines(it, opts));
        continue;
      }
      heads.set(it.id, lines.length);
      if (r.kind === 'notice' && r.rig.kind === 'handoff' && r.rig.qitem && r.status !== 'refused') cards.set(it.id, r.rig.qitem);
      push(it.id, gutter(rigLines(r, inner)));
      const { raw, title } = rawOf(r, packets, o.t);
      const reply = replyOf(it, opts);
      rig.set(it.id, { raw, title, ...(reply ? { reply } : {}) });
      if (o.raws?.has(it.id)) push(it.id, gutter(rawBox(raw, title, inner)));
    }
  });
  return { lines, keys, turns: turnOf, rig, heads, cards, remote };
}

/** The OpenRig element key b and r act on: the lowest one with a line in the view (`top`…`bottom`, line indexes). */
export function selectedRig(v: Pick<ThreadView, 'keys' | 'rig'> & Partial<Pick<ThreadView, 'remote'>>, top: number, bottom: number): string | undefined {
  for (let i = Math.min(bottom, v.keys.length - 1); i >= Math.max(0, top); i--) { const k = v.keys[i]!; if (v.rig.has(k) || v.remote?.has(k)) return k; }
  return undefined;
}

/** The line at the top of a scrolled view: its item's, `offset` lines in; the item folded away, its turn's line. -1: gone. */
export function anchorLine(v: Pick<ThreadView, 'keys' | 'turns'>, anchor: { key: string; offset: number }): number {
  const at = v.keys.indexOf(anchor.key);
  if (at >= 0) return at + anchor.offset;
  const turn = v.turns.get(anchor.key);
  return turn === undefined ? -1 : v.keys.indexOf(turn);
}

export const threadLines = (items: ThreadItem[], o: Omit<Opts, 'cap'> & { unfolded: boolean }): Line[] => threadView(items, o).lines;
/** The images of the prompts and tool rows of the turns shown in full (the last OPEN_TURNS, or all unfolded), oldest first. */
export function threadImages(items: ThreadItem[], unfolded: boolean): AttachmentRef[] {
  const all = turns(items);
  return (unfolded ? all : all.slice(-OPEN_TURNS)).flatMap(turn => turn.items.flatMap(it => (it.kind === 'prompt' || it.kind === 'tool' ? it.images ?? [] : [])));
}
