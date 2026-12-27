import { useCallback, useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import { isPending, modelName, putImage, span, splitId } from '@ledge/fleet';
import { contextShare, offers, offersAutoMode, type Pending, type Session } from '@ledge/protocol';
import { botState } from '@ledge/ui/bots/poseFor';
import { useEditing, useScreenKeys, useScreenSize, useTui } from '../context.js';
import { ChipsLine, useChips, useOpenImage, usePaste } from '../images.js';
import { machineLabel, modelLabel, paneName, TOOL_NAME } from '../model/labels.js';
import { cells, pad, row, type Line } from '../model/cells.js';
import { anchorLine, cardsInView, markRig, selectedRig, shellDraft, threadImages, threadView } from '../model/thread.js';
import { useRigRow } from '@ledge/fleet/openrig';
import type { DaemonClient } from '@ledge/fleet';
import type { RigRow } from '@ledge/protocol';
import { aboutDraft, type Peer } from '../model/rigLines.js';
import { ago, oneLine } from '../model/time.js';
import { C, STATE_COLOR } from '../theme.js';
import { Frame } from '../ui/Frame.js';
import { ModelPicker } from '../ui/ModelPicker.js';
import { Button } from '../ui/SessionCard.js';
import { adoptKeys, adoptLine, aKey, aLabel, confirmBar, planOf, useAdoptState } from '../adopt.js';
import { choices } from '../model/pending.js';
import { terminalKeys, terminalLines } from '../model/terminalAsk.js';
import { LineText, Lines } from '../ui/Lines.js';
import { useNow } from '../ui/now.js';
import { Tail } from '../ui/Tail.js';
import { Field, fieldRows } from '../ui/Field.js';
import { layout } from '../model/field.js';
import type { Messages } from '../i18n/lang.js';
import { TitledBox } from '../ui/TitledBox.js';
import { handOver } from '../handover.js';
import { decisionOf, useDecisionFlow, useDecisions } from '../decision.js';

type Mode = 'read' | 'reply' | 'note' | 'model';

export function SessionScreen() {
  const tui = useTui();
  const { selected: s, t } = tui;
  if (!s) return <Frame crumb="" keys={[['esc', t.keys.back]]}><Text color={C.faint}>{t.session.noSession}</Text></Frame>;
  return <SessionView key={s.id} s={s} />;
}

function SessionView({ s }: { s: Session }) {
  const tui = useTui();
  const { client, d, t, g, lang, actions, attach, toast, machines, kept, lastToast, tone, select, go } = tui;
  useAdoptState();
  const adoptPlanNow = planOf(machines, s);
  const adoptK = aKey(s, adoptPlanNow);
  const adoptA = aLabel(adoptK, t);
  const adoptBtn = adoptK && adoptK.kind !== 'busy' ? adoptA : null;
  const adoptRow = adoptLine(s, adoptPlanNow, t);
  const { columns, rows } = useScreenSize();
  const clock = useNow();
  /** Its relief failed (#40, D10): said under the crumb, H tries again. */
  const failedRelief = s.handover?.state === 'failed';
  /** A decision it put to the user (#40, PR 3, decision.tsx): said under the crumb, the oldest first; D answers it. */
  const decisions = useDecisions();
  const decision = decisionOf(decisions, s.id);
  const flow = useDecisionFlow(decisions);
  // Opened by key r on an OpenRig message elsewhere: on the composer, its draft already there.
  const [mode, setMode] = useState<Mode>(() => { if (kept.openReply !== s.id) return 'read'; kept.openReply = undefined; return 'reply'; });
  // The draft outlives the field, the screen and ctrl+c: it is kept by the TUI, by session.
  const [draft, setDraftState] = useState(() => kept.drafts.get(s.id) ?? '');
  const setDraft = (x: string) => { setDraftState(x); if (x) kept.drafts.set(s.id, x); else kept.drafts.delete(s.id); };
  const [browsing, setBrowsing] = useState(false);
  const [diffs, setDiffs] = useState(false);
  const [unfolded, setUnfolded] = useState(false);
  // The OpenRig elements whose raw is open (key b).
  const [raws, setRaws] = useState<ReadonlySet<string>>(() => new Set());
  const [terminal, setTerminal] = useState(false);
  // The line at the top of the box once scrolled, as an item and a line in it, so that a resize, a fold or new lines below
  // keep it in place; null follows the bottom of the thread.
  const [anchor, setAnchor] = useState<{ key: string; offset: number } | null>(null);
  useEditing(mode === 'reply' || mode === 'note' || flow.editing);

  // The thread is asked once per opening (and again after a reconnect drops it); its items then arrive one by one.
  const items = d.threads.get(s.id);
  useEffect(() => { if (!items && !s.offline) client.send({ type: 'session.thread', id: s.id }); }, [items === undefined, s.id, d.snapshotSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  const width = Math.max(20, columns - 6);
  const machine = splitId(s.id)?.machine ?? 'local';
  // An OpenRig sender's Ledge session (its `peer`, as the daemon names it): on this machine first.
  const sessions = d.sessions;
  const peer = useMemo(() => {
    const bare = (id: string) => splitId(id)?.id ?? id;
    return (id: string): Peer | undefined => {
      const x = d.byId.get(id) ?? sessions.find(y => bare(y.id) === bare(id) && (splitId(y.id)?.machine ?? 'local') === machine) ?? sessions.find(y => bare(y.id) === bare(id));
      return x ? { id: x.id, name: x.name } : undefined;
    };
  }, [sessions, machine]); // eslint-disable-line react-hooks/exhaustive-deps
  // The rows of OpenRig's task cards, as last read (decision 2: while the card is in view, again every 30 s); only from a
  // daemon that answers rows. A row stays as read once its card scrolls away.
  const rowsLive = machines.find(m => m.id === machine)?.daemon?.openrigRows === true;
  const [rowStates, setRows] = useState<ReadonlyMap<string, RigRow>>(() => new Map());
  const onRow = useCallback((qitem: string, row: RigRow | null) => setRows(x => {
    if ((x.get(qitem) ?? null) === row) return x;
    const n = new Map(x); if (row) n.set(qitem, row); else n.delete(qitem); return n;
  }), []);
  const row = useMemo(() => (q: string) => rowStates.get(q), [rowStates]);
  // A seat's Ledge session (`Session.rig.seat`), on this machine: who a row was passed to.
  const seat = useMemo(() => (address: string) => sessions.find(y => y.rig?.seat === address && (splitId(y.id)?.machine ?? 'local') === machine)?.name, [sessions, machine]);
  // The clock is not in here: a running action's spinner and time tick on their own (ui/Lines.tsx).
  const thread = useMemo(() => items ? threadView(items, { t, g, width, diffs, unfolded, peer, raws, row, seat }) : { lines: [] as Line[], keys: [] as string[], turns: new Map<string, string>(), rig: new Map(), heads: new Map(), cards: new Map(), remote: new Map<string, string>() }, [items, t, g, width, diffs, unfolded, tone, peer, raws, row, seat]);
  const { lines, keys: lineKeys } = thread;
  const p = s.pending;
  const [view, setView] = useState(10);
  const maxUp = Math.max(0, lines.length - view);
  // The anchored item folded away (space), its turn's line stays at the top.
  const at = anchor ? anchorLine(thread, anchor) : -1;
  const up = at < 0 ? 0 : Math.min(maxUp, Math.max(0, lines.length - view - at));
  const scroll = (to: number) => {
    const u = Math.min(maxUp, Math.max(0, to));
    if (u === 0) { setAnchor(null); return; }
    const top = lines.length - view - u, key = lineKeys[top]!;
    setAnchor({ key, offset: top - lineKeys.indexOf(key) });
  };

  // The OpenRig element b and r act on: the lowest one in view.
  const rigKey = selectedRig(thread, lines.length - view - up, lines.length - 1 - up);
  const rigEl = rigKey ? thread.rig.get(rigKey) : undefined;
  // A message from a session on another machine, selected: the bar names its sender's address (#81, scenario 3).
  const remoteFrom = rigKey ? thread.remote.get(rigKey) : undefined;
  const shown = useMemo(() => markRig(thread, rigKey, g), [thread, rigKey, g]);
  // The cards with a line in view, while the thread is drawn.
  const watched = rowsLive && mode !== 'model' && !terminal ? cardsInView(thread, lines.length - view - up, lines.length - 1 - up) : [];
  const replyTo = (target: Peer, text: string) => {
    const other = d.byId.get(target.id);
    if (other?.offline) { toast({ text: t.toast.offline(target.name), tone: 'info' }); return; }
    if (other?.source === 'hook_only') { toast({ text: t.toast.readOnly(target.name), tone: 'info' }); return; }
    // A draft already kept there stays, after the quote (once: r again does not quote twice).
    const quote = aboutDraft(text, t, g), was = kept.drafts.get(target.id) ?? '';
    kept.drafts.set(target.id, was.startsWith(quote) ? was : `${quote}${was}`);
    kept.openReply = target.id;
    select(target.id); go('session');
  };

  const images = useMemo(() => (items ? threadImages(items, unfolded) : []).map(ref => ({ ref, route: { id: s.id } })), [items, unfolded, s.id]);
  const chips = useChips(image => putImage(client, image, { id: s.id }));
  const paste = usePaste(chips);
  const openImage = useOpenImage();

  const canSwitch = machines.find(m => m.id === machine)?.daemon?.modelSwitch === true;

  /** false when refused at once: the field keeps the text. */
  const send = (text: string, { fromHistory }: { fromHistory: boolean }): boolean => {
    // A `!` command goes alone: the images wait in the field for the next ordinary instruction (the mockup's rule).
    const withImages = mode === 'reply' && !fromHistory && chips.items.length > 0 && !shellDraft(s, text);
    if (!text.trim() && !withImages) { setMode('read'); return true; }
    // An image still uploading or refused holds the send; a dialog question takes words only, the image waits.
    if (withImages && !chips.ready) return false;
    if (withImages && p?.kind === 'question') { toast({ text: t.images.dialog, tone: 'info' }); return false; }
    // Refused later, the text comes back as the draft, unless a draft was typed since: it stays, the text is one ↑ away.
    const taken = withImages ? chips.clear() : [];
    const back = (x: string) => { if (!kept.drafts.get(s.id)) setDraft(x); if (taken.length) chips.putBack(taken); };
    const how = taken.length ? { attachments: taken.flatMap(c => (c.id ? [c.id] : [])) } : undefined;
    if (!(mode === 'note' ? actions.denyWithNote(s, text.trim(), back) : actions.reply(s, text, back, how))) { if (taken.length) chips.putBack(taken); return false; }
    if (text.trim()) kept.sent.set(s.id, [...(kept.sent.get(s.id) ?? []), text]);
    // An entry of the history sent again leaves the draft as it was.
    if (!fromHistory) setDraft('');
    setMode('read');
    return true;
  };
  // Out of the field, the draft stays (and says so).
  const leave = () => { setMode('read'); setBrowsing(false); if (draft.trim()) toast({ text: t.toast.draftKept, tone: 'quiet' }); };

  // Alt+V pastes the clipboard picture; backspace on an empty field takes the last chip back. (The field ignores these keys.)
  useInput((input, key) => {
    if (key.meta && input === 'v') paste();
    else if ((key.backspace || key.delete) && draft === '') chips.removeLast();
  }, { isActive: mode === 'reply' });

  useScreenKeys((input, key) => {
    // A decision's answer being written or read again: its keys only.
    if (flow.onKey(input, key)) return true;
    if (mode === 'model') return true;
    if (mode !== 'read') {
      // ctrl+c leaves the field (keeping the draft) instead of quitting.
      if (key.ctrl && input === 'c') { leave(); return true; }
      // Too small, the field is not drawn (the app sends esc here only then): esc leaves it.
      if (key.escape) { leave(); return true; }
      return false;
    }
    // « Rattacher à Ledge » (docs/mockups/ledge-rattacher.html s9): its confirmation, c while it waits, a on a read-only session.
    if (adoptKeys(tui, s, input, key)) return true;
    if (key.pageUp) { scroll(up + view - 1); return true; }
    if (key.pageDown) { scroll(up - view + 1); return true; }
    if (input === 'k' || key.upArrow) { scroll(up + 1); return true; }
    if (input === 'j' || key.downArrow) { scroll(up - 1); return true; }
    if (input === 'G' || key.end) { setAnchor(null); return true; }
    if (input === ' ') { setUnfolded(u => !u); return true; }
    if (input === 'd') { setDiffs(x => !x); return true; }
    if (input === 't') { setTerminal(x => !x); return true; }
    if (input === 'o' && images.length) { openImage(images); return true; }
    if (input === 'a') { attach(s); return true; }
    // A relief that failed (#40, D10): H tries again, as on the overview.
    if (input === 'H' && failedRelief) { handOver(client, s, t, toast); return true; }
    if (input === 'D' && decision) { flow.start(decision); return true; }
    if (input === 'i') { actions.interrupt(s); return true; }
    if (input === 'm') {
      if (!canSwitch) toast({ text: t.toast.modelSwitch, tone: 'info' }); else setMode('model');
      return true;
    }
    if (input === 'b' && rigKey) { setRaws(x => { const n = new Set(x); if (n.has(rigKey)) n.delete(rigKey); else n.add(rigKey); return n; }); return true; }
    // r on an OpenRig message whose sender has a Ledge session answers the sender, there (↵ still writes here); a request
    // waiting keeps r for itself.
    if (input === 'r' && !p && rigEl?.reply) { replyTo(rigEl.reply.peer, rigEl.reply.text); return true; }
    if (input === 'r' || key.return) {
      if (s.offline) { toast({ text: t.toast.offline(s.name), tone: 'info' }); return true; }
      if (s.source === 'hook_only') { toast({ text: adoptA ? t.adopt.readOnly(s.name) : t.toast.readOnly(s.name), tone: 'info' }); return true; }
      if (p?.terminal) { toast({ text: t.toast.inTerminal(s.name), tone: 'info' }); return true; }
      const note = p && p.kind !== 'question' && input === 'r';
      if (note && !offers(s.tool, p.kind, 'note', p)) { toast({ text: t.toast.noNote(s.name), tone: 'info' }); return true; }
      // Enter on a permission does nothing: y or n answers it, r explains a refusal.
      if (p && p.kind !== 'question' && !note) return true;
      setMode(note ? 'note' : 'reply');
      return true;
    }
    if (/^[1-9]$/.test(input) && p?.kind !== 'question' && !p?.terminal) return false;
    if (input === 'x' && p?.terminal) return actions.key(s, input);
    if (input === 'y' || input === 'n' || input === 'A' || input === 'M' || /^[1-9]$/.test(input)) return actions.key(s, input);
    return false;
  });

  // The box's title carries model, effort, context and duration (docs/mockups/ledge-harness-usage.html); under 120 columns the
  // topic goes first. What is not known is not shown.
  const share = contextShare(s.context);
  const started = Date.parse(s.startedAt);
  const title = [
    s.name, ...(s.rig ? [t.overview.rigSeat(s.rig.name, s.rig.role ?? s.rig.seat)] : []), ...(columns >= 120 ? [oneLine(s.topic ?? s.title)] : []), TOOL_NAME[s.tool],
    [s.model ? modelName(s.model) : '', s.effort ? t.usage.efforts[s.effort] ?? s.effort : ''].filter(Boolean).join(' '),
    ...(share !== undefined ? [t.overview.context(Math.round(share * 100))] : []),
    ...(Number.isFinite(started) ? [span(Math.max(0, Math.floor(clock / 60_000) * 60_000 - started), lang)] : [])
  ].filter(Boolean).join(' · ');
  const showsThread = mode !== 'model' && !terminal && !!items && lines.length > 0;
  const above = lines.length - view - up;
  const foot = up > 0 ? t.session.scrolled(above, up) : lines.length > view ? t.session.above(lines.length - view) : undefined;
  const confirm = confirmBar(s, t);
  const shell = mode === 'reply' && shellDraft(s, draft);
  const keys: Array<readonly [string, string]> = confirm ? confirm.keys : flow.active ? flow.keys : mode === 'model' ? [['↑ ↓', t.keys.choose], ['← →', t.launch.effort], ['↵', t.keys.choose], ['esc', t.keys.cancel]]
    : mode !== 'read' && browsing ? [['↵', t.keys.resend], ['↑ ↓', t.keys.history], ['esc', t.keys.backToDraft]]
    : mode !== 'read' ? [['↵', shell ? t.keys.runCommand : t.keys.sendOnly], ...(mode === 'reply' ? [['alt+v', t.keys.image] as const] : []), ['alt+↵', t.keys.newLine], ['esc', t.keys.keepAndLeave], ['↑ ↓', t.keys.lineHistory], ['ctrl ← →', t.keys.word], ['ctrl+u', t.keys.clear]]
    : p?.terminal ? [['esc', t.keys.back], ['t', t.keys.terminal], ['a', t.keys.attach], ['j k', t.keys.scroll], [t.keys.space, t.keys.unfold], ['d', t.keys.diffs], ['i', t.keys.interrupt]]
    : [['esc', t.keys.back], ...(p ? [[offersAutoMode(p) ? 'y n A M' : 'y n A', t.keys.answer] as const] : []), ...(rigEl ? [['↵', t.keys.write] as const, ...(!p && rigEl.reply ? [['r', t.keys.replyTo(rigEl.reply.peer.name)] as const] : []), ['b', t.keys.raw] as const] : [['r', t.keys.write] as const]), ['j k', t.keys.scroll], [t.keys.space, t.keys.unfold], ['d', t.keys.diffs], ['t', t.keys.terminal], ['a', adoptA ?? t.keys.attach], ['m', t.keys.model], ['i', t.keys.interrupt], ...(images.length ? [['o', t.keys.openImage] as const] : []), ...(failedRelief ? [['H', t.keys.retry] as const] : []), ...(decision ? [['D', t.keys.decide] as const] : [])];
  // The rows, in this order: the request (its keys left out while writing), the field, the thread with what is left, drawn
  // only with room for a line. The request is cut only when even that does not fit.
  const editing = mode === 'reply' || mode === 'note';
  // Nothing is typed for a request its terminal answers: the field shows only a draft kept.
  const noField = !!p?.terminal && !editing && !draft;
  const body = rows - 2 - (lastToast ? 1 : 0) - (failedRelief ? 1 : 0) - (decision ? 1 : 0) - (adoptRow || adoptBtn ? 1 : 0) - (confirm ? 1 : 0);
  const inner = Math.max(20, columns - 4);
  // The field as high as its text, up to its most (its prefix and the cursor's cell kept, as it lays itself out); the images
  // pasted take a line above it.
  const below = (flow.active ? flow.height(columns, rows) : noField ? 0 : editing ? Math.min(fieldRows(columns, rows), layout(draft, Math.max(10, columns - 4) - 2).length) + 2 : 3) + (chips.items.length ? 1 : 0);
  let request = p ? ask(s, p, t, inner, p.terminal?.why === 'cut' ? Infinity : 4, !editing) : null;
  const over = request ? askRows(request, inner) + below - body : 0;
  if (p && request && over > 0) request = ask(s, p, t, inner, Math.max(1, (p.terminal?.why === 'cut' ? request.lines.length - 2 : 4) - over - (p.terminal?.why === 'cut' ? 1 : 0)), !editing);
  const room = body - below - (request ? askRows(request, inner) : 0);
  const drawsThread = mode === 'model' || room >= 3;
  return (
    <Frame crumb={`${s.repo ?? s.project}${s.branch ? ` › ${g.branch} ${s.branch}` : ''} › ${s.name} · ${machineLabel(s)}`} crumbShort={s.name} keys={keys} kept={draft !== ''} {...(confirm ? { prompt: confirm.prompt } : {})} {...(remoteFrom && !confirm && !flow.active && mode === 'read' ? { lead: { value: remoteFrom, what: t.session.senderAddress } } : {})}>
      {/* « Rattacher à Ledge » under the crumb, as a failed relief is: the step or the failure in its colour, then what a does. */}
      {adoptRow ? <Box paddingX={1} flexShrink={0}><Text wrap="truncate"><Text color={adoptRow.color}>↪ {adoptRow.text}</Text>{adoptRow.cancel ? <Text color={C.faint}> · c {t.adopt.no}</Text> : adoptBtn ? <Text color={C.faint}> · a {adoptBtn}</Text> : null}</Text></Box>
        : adoptBtn ? <Box paddingX={1} flexShrink={0}><Text wrap="truncate"><Text color={C.coral} backgroundColor={C.primary}> a · {adoptBtn} </Text></Text></Box> : null}
      {/* A relief that failed shows on the session (#40, D10, docs/mockups/ledge-remove-chat-p2.html): its words in red, H to retry. */}
      {failedRelief ? <Box paddingX={1} flexShrink={0}><Text wrap="truncate"><Text color={C.red}>{t.overview.reliefFailed(s.name, s.handover?.reason ?? '?')}</Text><Text color={C.faint}> · H {t.keys.retry}</Text></Text></Box> : null}
      {/* A decision it put to the user (#40, PR 3, design-ux): its words in amber, D to answer. */}
      {decision ? <Box paddingX={1} flexShrink={0}><Text wrap="truncate"><Text color={C.yellow}>{t.overview.decision(decision.giverName, decision.title)}</Text><Text color={C.faint}> · D {t.keys.decide}</Text></Text></Box> : null}
      {drawsThread ? <TitledBox title={terminal ? t.overview.terminal(paneName(s)) : title} flexGrow={1} minHeight={3} foot={showsThread ? foot : undefined}>
        {mode === 'model'
          ? <ModelPicker machine={machine} tool={s.tool} current={{ model: s.model ?? null, effort: s.effort ?? null }} onCancel={() => setMode('read')}
            onPick={pick => { client.send({ type: 'session.model', id: s.id, model: pick.model, effort: pick.effort }); toast({ text: t.toast.model(s.name, pick.model ?? t.session.defaultModel), tone: 'ok' }); setMode('read'); }} />
          : terminal ? <Tail lines={d.previews.get(s.id) ?? []} color={C.dim} empty={t.overview.noPreview} emptyColor={C.faint} />
          : !items ? <Text color={C.faint}>{t.session.loading}</Text>
          : lines.length === 0 ? <Text color={C.faint}>{t.session.empty}</Text>
          : <Lines lines={shown} up={up} onHeight={setView} />}
      </TitledBox> : null}
      {watched.map(q => <RowWatch key={q} client={client} machine={machine} qitem={q} onRow={onRow} />)}
      {p && request ? <PendingBox s={s} a={request} /> : null}
      <ChipsLine chips={chips.items} />
      {flow.active ? flow.view(columns, rows) : mode === 'reply' || mode === 'note'
        ? <Field title={shell ? t.session.shell.tag : mode === 'note' ? t.session.noteTitle(s.name) : t.session.replyTitle(s.name)} {...(shell ? { color: C.blue, note: t.session.shell.foot(s.name) } : {})} value={draft} onChange={setDraft} onSubmit={send} onEscape={leave}
          onBrowse={setBrowsing} history={kept.sent.get(s.id) ?? []} active placeholder={mode === 'note' ? t.session.noteFor(s.name) : t.session.replyTo(s.name)} />
        : noField ? null
        // Read: the draft kept, its first line dimmed; or what r does.
        : <TitledBox title={draft ? t.session.writeDraft : t.keys.write} foot={draft ? t.session.draftLines(draft.split('\n').length) : undefined} flexShrink={0}>
          <Text wrap="truncate"><Text color={C.coral}>{g.cursor} </Text>{draft ? <Text color={C.dim}>{draft.split('\n')[0]}</Text> : <Text color={C.faint}>{t.session.replyTo(s.name)}</Text>}</Text>
        </TitledBox>}
    </Frame>
  );
}

/** Reads one row while it is mounted (its card in view): dev-back's `useRigRow`, asked now and every RIG_ROW_REFRESH_MS. */
function RowWatch({ client, machine, qitem, onRow }: { client: DaemonClient; machine: string; qitem: string; onRow(qitem: string, row: RigRow | null): void }) {
  const { row, error } = useRigRow(client, machine, qitem, true);
  // An error answer (not found, OpenRig stopped…) leaves the card « état non suivi »; offline keeps the last row (useRigRow).
  useEffect(() => { if (row || error) onRow(qitem, row); }, [row, error, qitem, onRow]);
  return null;
}

/** `under`: the faint lines under the keys (what `M` does, where the dialog offers auto mode), folded at the box's width. */
export type Ask = { lines: Line[]; buttons: Array<{ label: string; k: string; primary?: boolean }>; under?: Line[] };

/** The request folded at `width` under an indent, at most `max` lines, and the keys that answer it (none while a field is
 *  open: the field has the keyboard). */
function ask(s: Session, p: Pending, t: Messages, width: number, max: number, buttons: boolean): Ask {
  if (p.terminal) return { lines: terminalLines(s, p, t, width, max), buttons: buttons ? terminalKeys(p, t) : [] };
  const more = { text: ' …', color: C.faint };
  const lines: Line[] = p.kind === 'question'
    ? row([], [{ text: oneLine(p.text), color: C.fg }], null, width, { max, more })
    : [[{ text: `${t.session.wants(s.name)}${p.tool ? ' ' : ''}`, color: C.fg }, ...(p.tool ? [{ text: `(${p.tool})`, color: C.faint }] : []), { text: t.session.colon, color: C.fg }],
      ...row([pad(2)], [{ text: oneLine(p.text), color: C.fg, bold: true }], null, width, { max, more })];
  const all = !buttons ? [] : p.kind === 'question'
    ? choices(p).slice(0, 9).map((c, i) => ({ label: `${c.n} · ${c.label}`, k: String(c.n), primary: i === 0 }))
    : [{ label: t.overview.allow, k: 'y', primary: true }, { label: t.overview.deny, k: 'n' },
      ...(offers(s.tool, p.kind, 'always', p) ? [{ label: t.overview.always, k: 'A' }] : []),
      ...(offersAutoMode(p) ? [{ label: t.overview.autoMode, k: 'M' }] : []),
      ...(offers(s.tool, p.kind, 'note', p) ? [{ label: t.overview.denyWithNote, k: 'r' }] : [])];
  const under = buttons && offersAutoMode(p) ? row([], [{ text: t.session.autoModeLine(s.name), color: C.faint }], null, width) : undefined;
  return { lines, buttons: all, ...(under ? { under } : {}) };
}

/** The rows the request's box takes: its borders, its lines, then a blank row and its keys, wrapped as Ink wraps them. */
export function askRows(a: Ask, width: number): number {
  let rows = 0, used = Infinity;
  for (const b of a.buttons) {
    const w = cells(b.label) + cells(b.k) + 3;
    // A key wider than the box wraps on as many rows.
    if (used + 2 + w > width) { rows += Math.max(1, Math.ceil(w / width)); used = Math.min(w, width); } else used += 2 + w;
  }
  return 2 + a.lines.length + (rows ? 1 + rows : 0) + (a.under?.length ?? 0);
}

/** What the session waits for: the request and how to answer. */
function PendingBox({ s, a }: { s: Session; a: Ask }) {
  const { t } = useTui();
  // The only part of the screen with the clock: « depuis 2 min ».
  const now = useNow();
  const state = botState(s);
  return (
    <TitledBox title={t.session.since(t.state[state], ago(s.lastActivityAt, now, t.time))} color={s.pending?.terminal ? STATE_COLOR[state] : isPending(s) ? C.red : C.line} titleColor={STATE_COLOR[state]} flexShrink={0}>
      {a.lines.map((l, i) => <LineText key={i} line={l} />)}
      {a.buttons.length ? (
        <Box marginTop={1} columnGap={2} flexWrap="wrap">
          {a.buttons.map(b => <Button key={b.k} label={b.label} k={b.k} primary={b.primary} />)}
        </Box>
      ) : null}
      {a.under?.map((l, i) => <LineText key={`u${i}`} line={l} />)}
    </TitledBox>
  );
}
