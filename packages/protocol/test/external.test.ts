import { describe, it, expect } from 'vitest';
import { ClientMessageSchema, ExternalNameSchema, externalId, externalLabel, externalNameOf, isExternalId, recipientOf, type Session } from '../src/index.js';

type Who = Parameters<typeof recipientOf>[0];
const session = (o: Partial<Session> = {}): Who => ({ name: 'Eli', source: 'launcher', state: 'idle', tmuxSession: 'ledge-ab89', ...o });

describe('external sender ids', () => {
  it('maps a name to its id and back', () => {
    expect(externalId('gitlab-watch')).toBe('ext:gitlab-watch');
    expect(isExternalId('ext:x')).toBe(true);
    expect(isExternalId('ab89')).toBe(false);
    expect(externalNameOf('ext:x')).toBe('x');
    expect(externalNameOf('ab89')).toBeUndefined();
    expect(externalLabel('gw')).toBe('gw (hors Ledge)');
  });
  it('takes lowercase names of 32 characters at most', () => {
    for (const ok of ['gitlab-watch', 'a1', 'x'.repeat(32)]) expect(ExternalNameSchema.safeParse(ok).success).toBe(true);
    for (const bad of ['', 'Eli', '-x', 'a b', 'x'.repeat(33), 'a_b', 'é']) expect(ExternalNameSchema.safeParse(bad).success).toBe(false);
  });
});

describe('external sender on the wire', () => {
  it('parses a message, a read and a task from a program', () => {
    expect(ClientMessageSchema.parse({ type: 'session.message', rid: 'r', from: 'ext:gw', external: 'gw', to: 'Eli', text: 'hi' })).toMatchObject({ external: 'gw' });
    expect(ClientMessageSchema.parse({ type: 'message.read', id: 'abc123', by: 'ext:gw', external: 'gw' })).toMatchObject({ external: 'gw' });
    expect(ClientMessageSchema.parse({ type: 'task.cmd', rid: 'r', by: 'ext:gw', external: 'gw', op: 'give', to: 'Eli', title: 't' })).toMatchObject({ external: 'gw' });
  });
  it('refuses a malformed external name', () => {
    expect(ClientMessageSchema.safeParse({ type: 'session.message', rid: 'r', from: 'ext:Gw', external: 'Gw', to: 'Eli', text: 'hi' }).success).toBe(false);
  });
});

describe('recipientOf', () => {
  it('a session Ledge launched, live: Ledge types into it', () => {
    expect(recipientOf(session())).toEqual({ via: 'ledge', reachable: true });
    expect(recipientOf(session({ tmuxSession: null, backend: 'omp-rpc' }))).toEqual({ via: 'ledge', reachable: true });
  });
  it('a session known from its hooks only, or ended: not reachable, with the refusal', () => {
    expect(recipientOf(session({ source: 'hook_only', tmuxSession: null }))).toEqual({ via: 'ledge', reachable: false, reason: "Eli n'a pas été lancée par Ledge : impossible de lui écrire" });
    expect(recipientOf(session({ state: 'exited' }))).toEqual({ via: 'ledge', reachable: false, reason: "Eli s'est terminée : impossible de lui écrire" });
    expect(recipientOf(session({ archivedAt: '2026-12-02T10:00:00.000Z' }))).toMatchObject({ reachable: false });
  });
  it('an OpenRig seat: through OpenRig, with its session name, adopted or not', () => {
    const rig = { seat: 'operator-agent@kernel', name: 'kernel' };
    expect(recipientOf(session({ source: 'hook_only', tmuxSession: null, rig }))).toEqual({ via: 'openrig', reachable: true, seat: 'operator-agent@kernel' });
    expect(recipientOf(session({ source: 'rig', tmuxSession: 'operator-agent@kernel', rig }))).toEqual({ via: 'openrig', reachable: true, seat: 'operator-agent@kernel' });
    expect(recipientOf(session({ source: 'rig', tmuxSession: 'operator-agent@kernel' }))).toEqual({ via: 'openrig', reachable: true, seat: 'operator-agent@kernel' });
    expect(recipientOf(session({ source: 'hook_only', state: 'exited', tmuxSession: null, rig }))).toEqual({ via: 'openrig', reachable: false, seat: 'operator-agent@kernel', reason: "Eli s'est terminée : impossible de lui écrire" });
  });
});

describe('a reused retry key', () => {
  it('names the program\'s key, in French and English', async () => {
    const { KEY_REUSED_TEXT, retryKeyOf } = await import('../src/external.js');
    expect(retryKeyOf('ext:gw', 'ext:gw:mr118-note-4521')).toBe('mr118-note-4521');
    expect(retryKeyOf('ab89', 'r1')).toBe('r1');
    expect(KEY_REUSED_TEXT.fr('k')).toBe('la clé --id k a déjà servi pour un autre envoi (autre destinataire ou autre texte) ; le premier envoi reste : change de clé');
    expect(KEY_REUSED_TEXT.en('k')).toBe('key --id k was already used for a different send (another recipient or text); the first send stands: use a new key');
  });
});

describe('a keyed send not saved to disk', () => {
  it('says why, in French and English, and the why reads back from the French', async () => {
    const { NOT_SAVED_TEXT, notSavedWhy } = await import('../src/external.js');
    expect(NOT_SAVED_TEXT.fr('EACCES: mail.json')).toBe("Ledge n'a pas pu enregistrer l'envoi sur disque (EACCES: mail.json) : renvoie-le avec la même clé");
    expect(NOT_SAVED_TEXT.en('EACCES: mail.json')).toBe('Ledge could not save the send to disk (EACCES: mail.json): send it again with the same key');
    expect(notSavedWhy(NOT_SAVED_TEXT.fr('ENOSPC (x)'))).toBe('ENOSPC (x)');
    expect(notSavedWhy('autre chose')).toBeUndefined();
  });
});
