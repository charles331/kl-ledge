import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, DaemonInfoSchema, ServerMessageSchema } from '../src/messages.js';

const id = '0123456789abcdef';
const entry = { id, name: 'ledge-dev', group: 'repo', path: '/p/openrig/rig.yaml', project: 'Ledge', mtime: 1 };

describe('#164 OpenRig spec messages', () => {
  it('round-trips the asks and keeps the capability', () => {
    for (const m of [
      { type: 'openrig.specList', requestId: 'r', machineId: 'server' }, { type: 'openrig.specDetail', requestId: 'r', id },
      { type: 'openrig.specValidate', requestId: 'r', id }, { type: 'openrig.specSearch', requestId: 'r', on: false },
      { type: 'openrig.specDuplicate', requestId: 'r', id, name: 'copy' }, { type: 'openrig.specRemove', requestId: 'r', id }
    ]) expect(ClientMessageSchema.parse(m)).toEqual(m);
    expect(DaemonInfoSchema.parse({ version: '1', install: 'npm', systemd: true, openrigSpecs: true }).openrigSpecs).toBe(true);
  });

  it('a path is not an id', () => {
    for (const bad of ['/etc/passwd', '../rig.yaml', 'ledge-dev', '', id.toUpperCase()]) {
      expect(ClientMessageSchema.safeParse({ type: 'openrig.specDetail', requestId: 'r', id: bad }).success).toBe(false);
      expect(ClientMessageSchema.safeParse({ type: 'openrig.specValidate', requestId: 'r', id: bad }).success).toBe(false);
      expect(ClientMessageSchema.safeParse({ type: 'openrig.specRemove', requestId: 'r', id: bad }).success).toBe(false);
      expect(ClientMessageSchema.safeParse({ type: 'openrig.specDuplicate', requestId: 'r', id: bad, name: 'copy' }).success).toBe(false);
    }
    // Nor is a copy's name: `rig` would read a `-` as a flag, and a folder is made of it.
    for (const name of ['', '-x', '../x', 'a/b', 'a b']) expect(ClientMessageSchema.safeParse({ type: 'openrig.specDuplicate', requestId: 'r', id, name }).success).toBe(false);
  });

  it('round-trips the answers, with a value or with an error only', () => {
    const check = { kind: 'validate', at: 2, ok: false, stages: [], errors: ['pods: must contain at least one pod'], warnings: [] };
    const pods = [{ id: 'dev', members: [{ id: 'build', runtime: 'claude-code', agent: 'developer', ref: 'local:agents/developer', cwd: '..' }] }];
    for (const m of [
      { type: 'openrig.specListed', requestId: 'r', list: { specs: [entry, { ...entry, unreadable: { line: 3, message: 'bad' } }], library: 'stopped', searchRepos: true } },
      { type: 'openrig.specListed', requestId: 'r', machineId: 'server', error: 'outdated' },
      { type: 'openrig.specDetailed', requestId: 'r', detail: { entry, yaml: 'name: x', pods, policy: 'builtin:auto', folders: ['/p'], checked: check } },
      { type: 'openrig.specDetailed', requestId: 'r', error: 'unknown_spec' },
      { type: 'openrig.specValidated', requestId: 'r', check }, { type: 'openrig.specValidated', requestId: 'r', error: 'failed' },
      { type: 'openrig.specSearched', requestId: 'r', ok: true, searchRepos: false }, { type: 'openrig.specSearched', requestId: 'r', ok: false, error: 'offline' },
      { type: 'openrig.specDuplicated', requestId: 'r', ok: true, specId: id, path: '/l/copy', depends: ['/p/x'] }, { type: 'openrig.specDuplicated', requestId: 'r', ok: false, error: 'exists' },
      { type: 'openrig.specRemoved', requestId: 'r', ok: true, kept: '/l/rig.yaml.removed' }, { type: 'openrig.specRemoved', requestId: 'r', ok: false, error: 'not_yours' }
    ]) expect(ServerMessageSchema.parse(m)).toEqual(m);
  });

  it('the older answer to openrig.specs is still read', () => {
    const m = { type: 'openrig.specList', requestId: 'r', specs: [], error: 'daemon_stopped' };
    expect(ServerMessageSchema.parse(m)).toEqual(m);
  });

  it('what a newer daemon adds does not hide the rest', () => {
    expect(ServerMessageSchema.parse({ type: 'openrig.specListed', requestId: 'r', list: { specs: [{ ...entry, group: 'later' }, entry], library: 'later', searchRepos: true } }))
      .toEqual({ type: 'openrig.specListed', requestId: 'r', list: { specs: [entry], library: 'failed', searchRepos: true } });
    const m = ServerMessageSchema.parse({ type: 'openrig.specDetailed', requestId: 'r', detail: { entry, yaml: '', pods: [], folders: [], checked: { kind: 'later' } } });
    expect(m).toMatchObject({ detail: { entry, checked: undefined } });
  });
});
