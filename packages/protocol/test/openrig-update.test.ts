// #164: OpenRig's update and its backups on the wire: what a client may ask, and answers a newer daemon may have changed.
import { describe, expect, it } from 'vitest';
import { openRigUpdateActs, parseClientMessage, parseServerMessage, type OpenRigUpdateAsk } from '../src/index.js';

const ASKS: OpenRigUpdateAsk[] = [
  { kind: 'read' }, { kind: 'check' }, { kind: 'retryStart' }, { kind: 'comeBack' }, { kind: 'backup' },
  { kind: 'start', to: '0.8.3', restore: 'last' }, { kind: 'start', to: '0.8.3', restore: 'none', noKernel: true }, { kind: 'notify', on: false },
  { kind: 'removeBackup', id: 'ledge-20261222-100000' }, { kind: 'folder', id: 'openrig.sqlite.before-0.8.1 (copie)' }
];
const run = { from: '0.8.1', to: '0.8.3', startedAt: 1, phase: 'running', steps: [{ id: 'prepare', state: 'running' }] };
const view = { installed: '0.8.1', latest: '0.8.3', available: true, notify: true, backups: [], bytes: 0, run };

describe('#164 openrig.update', () => {
  it.each(ASKS)('takes $kind as it is', ask => {
    const m = { type: 'openrig.update', requestId: 'r', machineId: 'server', ask };
    expect(parseClientMessage(m)).toEqual(m);
  });

  it.each([
    { kind: 'start', to: '--registry=http://x', restore: 'last' }, { kind: 'start', to: '0.8', restore: 'last' }, { kind: 'start', to: 'latest', restore: 'last' },
    { kind: 'start', to: '0.8.3' }, { kind: 'start', to: `0.8.3-${'a'.repeat(80)}`, restore: 'last' },
    { kind: 'removeBackup', id: '' }, { kind: 'removeBackup', id: '..' }, { kind: 'removeBackup', id: '../studio' }, { kind: 'folder', id: 'a\\b' }, { kind: 'folder', id: 'a\0b' },
    { kind: 'folder', id: 'a'.repeat(300) }, { kind: 'notify' }, { kind: 'restoreAny' }
  ])('refuses %j', ask => {
    expect(() => parseClientMessage({ type: 'openrig.update', requestId: 'r', ask })).toThrow();
  });

  it('says which asks change something', () => {
    expect(ASKS.filter(a => !openRigUpdateActs(a)).map(a => a.kind)).toEqual(['read', 'check', 'folder']);
  });
});

describe('#164 what the daemon tells', () => {
  it('answers and pushes round-trip', () => {
    const state = { type: 'openrig.updateState', requestId: 'r', machineId: 'server', view, result: 'started', folder: '/h/b', error: 'failed' };
    expect(parseServerMessage(state)).toEqual(state);
    const changed = { type: 'openrig.updateChanged', view };
    expect(parseServerMessage(changed)).toEqual(changed);
  });

  it('a newer daemon’s phase, step, state, reason, refusal and result are kept or read as unknown, the rest whole', () => {
    const newer = { ...view, refused: 'on_a_boat', backups: [{ id: 'x', at: 1, bytes: 2, by: 'cloud', deletable: false }],
      run: { ...run, phase: 'migrating', reason: 'moon', allowed: ['fly', 'comeBack'], steps: [{ id: 'migrate', state: 'paused' }, { id: 'stop', state: 'done' }] } };
    const m = parseServerMessage({ type: 'openrig.updateState', requestId: 'r', result: 'postponed', view: newer });
    expect(m).toMatchObject({ result: 'postponed', view: { installed: '0.8.1', refused: 'on_a_boat', backups: [{ id: 'x', by: 'hand' }],
      run: { from: '0.8.1', phase: 'unknown', reason: 'moon', allowed: ['comeBack'], steps: [{ id: 'migrate', state: 'waiting' }, { id: 'stop', state: 'done' }] } } });
  });

  it('the capability is optional, and kept', () => {
    const snapshot = (over: object) => parseServerMessage({ type: 'snapshot', sessions: [], daemon: { version: '1.0.0', install: 'npm', systemd: true, ...over } });
    expect(snapshot({ openrigUpdate: true })).toMatchObject({ daemon: { openrigUpdate: true } });
    expect(snapshot({})).toMatchObject({ daemon: { version: '1.0.0' } });
  });
});
