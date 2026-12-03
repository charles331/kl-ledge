import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '@ledge/protocol';
import { Store } from '../src/daemon/store.js';
import { createMailbox, REMOTE_PREFIX, type Mailbox, type MailboxDeps } from '../src/daemon/mailbox.js';

const T0 = '2026-12-02T20:00:00.000Z';
const mk = (id: string, extra: Partial<Session> = {}): Session => ({ id, name: 'Otto', tool: 'claude', cwd: '/w/ledge', project: 'ledge', title: 'Otto · ledge',
  tmuxSession: `ledge-${id}`, state: 'idle', helpers: [], startedAt: T0, lastActivityAt: T0, source: 'launcher', ...extra });
const flush = () => new Promise(r => setTimeout(r, 0));
const FROM = `${REMOTE_PREFIX}${'a'.repeat(32)}:s9`;

let store: Store; let typed: Array<[string, string]>; let sentCalls: unknown[][]; let failed: Array<[string, string]>;
let answer: () => Promise<string | null>; let box: Mailbox;

beforeEach(() => {
  store = new Store({ journalPath: join(mkdtempSync(join(tmpdir(), 'mailbox-')), 'j.json') });
  typed = []; sentCalls = []; failed = []; answer = async () => null;
  store.upsert(mk('s1'));
  const sent: MailboxDeps['sent'] = { record: (...a) => { sentCalls.push(['record', ...a]); }, mark: (...a) => { sentCalls.push(['mark', ...a]); } };
  box = createMailbox({ store, typing: new Set(), sent, now: () => T0, replyTo: (id, text) => { typed.push([id, text]); return answer(); },
    remoteFailed: (m, reason) => { failed.push([m.rid, reason]); } });
});

describe('mailbox: a sender on another machine', () => {
  it('types the message with the address to answer at, and keeps no card on this machine', async () => {
    const ack = box.submit({ type: 'session.message', rid: 'p1', from: FROM, to: 'Otto', text: 'Salut' }, { remote: { address: 'PC:Nova', tool: 'claude' } });
    expect(ack.outcome).toBe('accepted');
    await flush();
    expect(typed[0]![1]).toContain('from="PC:Nova"');
    expect(typed[0]![1]).toContain('SendMessage vers PC:Nova');
    expect(sentCalls).toEqual([]);
  });

  it('tells a codex receiver to answer with ledge send PC:Nova', async () => {
    store.upsert(mk('s1', { tool: 'codex' }));
    box.submit({ type: 'session.message', rid: 'p1', from: FROM, to: 'Otto', text: 'Salut' }, { remote: { address: 'PC:Nova', tool: 'claude' } });
    await flush();
    expect(typed[0]![1]).toContain('ledge send PC:Nova');
  });

  it('gives a failure to its machine rather than to a local session', async () => {
    answer = async () => 'no terminal';
    box.submit({ type: 'session.message', rid: 'p1', from: FROM, to: 'Otto', text: 'Salut' }, { remote: { address: 'PC:Nova', tool: 'claude' } });
    await flush(); await flush();
    expect(failed).toEqual([['p1', 'no terminal']]);
    expect(sentCalls).toEqual([]);
  });

  it('refuses a remote message whose sender id is not a remote one', () => {
    expect(box.submit({ type: 'session.message', rid: 'p1', from: 's1', to: 'Otto', text: 'Salut' }, { remote: { address: 'PC:Nova', tool: 'claude' } }).outcome).toBe('refused');
  });
});
