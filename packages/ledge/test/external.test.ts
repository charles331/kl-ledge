import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ClientMessage, MessageAck, Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { createMailbox, recipientNamed, type Mailbox, type MailboxDeps } from '../src/daemon/mailbox.js';
import { externalNote, formatLedgeMessage, ledgeMessages, mailId, stripNote } from '../src/daemon/crossSession.js';
import { checkExternal, externalRefusal } from '../src/daemon/external.js';

const T0 = '2026-12-02T08:00:00.000Z';
const mk = (id: string, extra: Partial<Session> = {}): Session => ({ id, name: 'Eli', tool: 'codex', cwd: '/w/ledge', project: 'ledge', title: 'Eli · ledge',
  tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra });
const ext = (extra: Partial<Extract<ClientMessage, { type: 'session.message' }>> = {}): Extract<ClientMessage, { type: 'session.message' }> =>
  ({ type: 'session.message', rid: 'r1', from: 'ext:gw', external: 'gw', to: 'Eli', text: 'Joffrey a commenté !118', ...extra });

let store: Store; let typed: Array<[string, string]>; let sentCalls: unknown[][]; let box: Mailbox;
const flush = () => new Promise(r => setTimeout(r, 0));
const sent: MailboxDeps['sent'] = { record: (...a) => { sentCalls.push(['record', ...a]); }, mark: (...a) => { sentCalls.push(['mark', ...a]); } };

beforeEach(() => {
  store = new Store({ journalPath: join(mkdtempSync(join(tmpdir(), 'external-')), 'j.json') });
  typed = []; sentCalls = [];
  store.upsert(mk('ab89'));
  box = createMailbox({ store, typing: new Set(), sent, now: () => T0, replyTo: async (id, text) => { typed.push([id, text]); return null; } });
});

describe('a message from a program outside Ledge', () => {
  it('is typed as from « gw (hors Ledge) », with no tool and the no-reply note, and no card anywhere', async () => {
    expect(box.submit(ext())).toMatchObject({ outcome: 'accepted' });
    await flush();
    expect(typed).toHaveLength(1);
    const [, text] = typed[0]!;
    expect(text).toContain('from="gw (hors Ledge)"');
    expect(text).toContain('pas de réponse possible');
    expect(text).not.toContain('tool=');
    expect(text).toBe(formatLedgeMessage({ from: 'gw (hors Ledge)', text: 'Joffrey a commenté !118', to: 'codex', id: mailId('r1') }));
    expect(sentCalls).toEqual([]);
  });

  it('a script retrying with the same rid is delivered once', async () => {
    box.submit(ext()); box.submit(ext()); await flush();
    expect(typed).toHaveLength(1);
  });

  it('its long body is read back by its sender', () => {
    const long = Array.from({ length: 12 }, (_, i) => `ligne ${i}`).join('\n');
    box.submit(ext({ text: long }));
    expect(box.read({ type: 'message.read', id: mailId('r1'), by: 'ext:gw', external: 'gw' })).toMatchObject({ from: 'gw (hors Ledge)', to: 'Eli', text: long });
    expect(box.read({ type: 'message.read', id: mailId('r1'), by: 'ext:other', external: 'other' })).toMatchObject({ reason: expect.stringContaining("ne t'est pas adressé") });
  });

  it('an agent answering it is told it cannot, by its name, its label or its id', () => {
    store.upsert(mk('c3d1', { name: 'Pim' }));
    box.submit(ext());
    for (const to of ['gw', 'gw (hors Ledge)', 'ext:gw']) {
      expect(box.submit({ type: 'session.message', rid: `back-${to}`, from: 'ab89', to, text: 'merci' })).toEqual(
        { type: 'message.ack', rid: `back-${to}`, outcome: 'refused', reason: 'gw est un programme hors Ledge : pas de réponse possible' });
    }
    // A name nobody wrote from stays unknown.
    expect(box.submit({ type: 'session.message', rid: 'x', from: 'ab89', to: 'other', text: 'merci' })).toMatchObject({ reason: 'aucune session Ledge nommée other' });
  });
});

describe('names two live sessions share', () => {
  beforeEach(() => { store.upsert(mk('c3d1', { name: 'Eli' })); });
  it('are refused with their ids, for every sender', () => {
    expect(box.submit(ext())).toMatchObject({ outcome: 'refused', reason: "deux sessions s'appellent Eli : ab89, c3d1 ; vise l'id" });
    store.upsert(mk('zz00', { name: 'Pim' }));
    expect(box.submit({ type: 'session.message', rid: 'r2', from: 'zz00', to: 'Eli', text: 'hi' })).toMatchObject({ outcome: 'refused', reason: "deux sessions s'appellent Eli : ab89, c3d1 ; vise l'id" });
  });
  it('an id aims at one', async () => {
    expect(box.submit(ext({ to: 'c3d1' }))).toMatchObject({ outcome: 'accepted' });
    await flush();
    expect(typed.map(t => t[0])).toEqual(['c3d1']);
  });
  it('recipientNamed: an id first, then a name, ambiguous when two live share it', () => {
    expect(recipientNamed(store, 'ab89')).toMatchObject({ id: 'ab89' });
    expect(recipientNamed(store, 'Eli')).toEqual({ ambiguous: [expect.objectContaining({ id: 'ab89' }), expect.objectContaining({ id: 'c3d1' })] });
    store.upsert({ ...store.get('c3d1')!, state: 'exited' });
    expect(recipientNamed(store, 'Eli')).toMatchObject({ id: 'ab89' });
  });
});

describe('checkExternal and externalRefusal', () => {
  it('the sender id must be the program name\'s', () => {
    expect(checkExternal({ external: 'gw', from: 'ext:gw' })).toBeUndefined();
    expect(checkExternal({ from: 'ab89' })).toBeUndefined();
    expect(checkExternal({ external: 'gw', from: 'ext:other' })).toBeDefined();
    expect(checkExternal({ external: 'gw', from: 'ab89' })).toBeDefined();
    expect(checkExternal({ from: 'ext:gw' })).toBeDefined();
    expect(checkExternal({ external: 'gw', by: 'ext:gw' })).toBeUndefined();
  });
  it('a program cannot take a live session\'s name (any case), a seat\'s, or Ledge\'s', () => {
    store.upsert(mk('op01', { name: 'Ops', source: 'hook_only', tmuxSession: null, rig: { seat: 'operator-agent@kernel', name: 'kernel' } }));
    expect(externalRefusal(store, 'eli')).toBe("le nom eli est déjà celui d'une session ou d'un siège");
    expect(externalRefusal(store, 'operator-agent@kernel')).toBeDefined();
    expect(externalRefusal(store, 'ledge')).toBeDefined();
    expect(externalRefusal(store, 'gitlab-watch')).toBeUndefined();
    store.upsert({ ...store.get('ab89')!, state: 'exited' });
    expect(externalRefusal(store, 'eli')).toBeUndefined();
  });
});

describe('the note of a program\'s message', () => {
  it('is stripped, its sender named', () => {
    expect(stripNote(`${externalNote('gw (hors Ledge)')} hi`)).toEqual({ sender: 'gw (hors Ledge)', text: 'hi' });
  });
  it('a block with no tool parses', () => {
    const typedText = formatLedgeMessage({ from: 'gw (hors Ledge)', text: 'hi', to: 'claude', id: 'm123456' });
    expect(ledgeMessages(typedText)).toEqual([{ from: 'gw (hors Ledge)', id: 'm123456', text: 'hi' }]);
  });
});

describe('a key sent again with another recipient or text (review of 0c45410c, finding 1)', () => {
  it('is refused, the first send stands; the same send still answers as before, across a restart', async () => {
    let saved: Parameters<NonNullable<MailboxDeps['journal']>['save']>[0] | undefined;
    const journal = { load: () => saved, save: (s: typeof saved) => { saved = s; } };
    store.upsert(mk('c3d1', { name: 'Pim' }));
    const open = () => createMailbox({ store, typing: new Set(), sent, now: () => T0, journal, replyTo: async (id, text) => { typed.push([id, text]); return null; } });
    const first = open();
    const rid = 'ext:gw:mr118';
    expect(first.submit(ext({ rid }))).toMatchObject({ outcome: 'accepted' });
    const reused = { type: 'message.ack', rid, outcome: 'refused', code: 'key_reused', reason: 'la clé --id mr118 a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé' };
    expect(first.submit(ext({ rid, text: 'autre chose' }))).toEqual(reused);
    expect(first.submit(ext({ rid, to: 'Pim' }))).toEqual(reused);
    await flush();
    first.close();
    const again = open();
    expect(again.submit(ext({ rid }))).toMatchObject({ outcome: 'accepted' });
    expect(again.submit(ext({ rid, to: 'Pim' }))).toEqual(reused);
    await flush();
    expect(typed.map(t => t[0])).toEqual(['ab89']);
  });
  it('an older journal (a rid with no print) answers as before', () => {
    const saved = { queue: [], bodies: [], seen: [['ext:gw:old', { type: 'message.ack', rid: 'ext:gw:old', outcome: 'accepted' }]] as Array<[string, MessageAck]> };
    const box2 = createMailbox({ store, typing: new Set(), sent, now: () => T0, journal: { load: () => saved, save: () => {} }, replyTo: async () => null });
    expect(box2.submit(ext({ rid: 'ext:gw:old', text: 'autre' }))).toMatchObject({ outcome: 'accepted' });
  });
});

describe('a message resent after a daemon restart (review finding 3)', () => {
  it('is not typed twice: the rids answered outlive the daemon with the queue', async () => {
    let saved: Parameters<NonNullable<MailboxDeps['journal']>['save']>[0] | undefined;
    const journal = { load: () => saved, save: (s: typeof saved) => { saved = s; } };
    store.upsert(mk('ab89', { state: 'working' }));
    const first = createMailbox({ store, typing: new Set(), sent, now: () => T0, journal, replyTo: async (id, text) => { typed.push([id, text]); return null; } });
    expect(first.submit(ext({ rid: 'ext:gw:mr118-note-4521' }))).toMatchObject({ outcome: 'queued' });
    first.close();
    const again = createMailbox({ store, typing: new Set(), sent, now: () => T0, journal, replyTo: async (id, text) => { typed.push([id, text]); return null; } });
    expect(again.submit(ext({ rid: 'ext:gw:mr118-note-4521' }))).toMatchObject({ outcome: 'queued' });
    store.upsert({ ...store.get('ab89')!, state: 'idle' }); await flush();
    expect(typed).toHaveLength(1);
  });
});
