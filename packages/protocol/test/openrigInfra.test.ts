import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, DaemonInfoSchema, ServerMessageSchema } from '../src/messages.js';
import { OpenRigInfraSchema } from '../src/openrigInfra.js';

const at = '2026-12-22T10:00:00Z';

describe('OpenRig infrastructure messages', () => {
  it('round-trips the client requests and keeps the capability', () => {
    for (const type of ['openrig.infra', 'openrig.log']) {
      const m = { type, requestId: 'r1', machineId: 'server' };
      expect(ClientMessageSchema.parse(m)).toEqual(m);
    }
    expect(DaemonInfoSchema.parse({ version: '1', install: 'npm', systemd: true, openrigInfra: true }).openrigInfra).toBe(true);
  });

  it('takes the machine’s system as one of its names, never as text', () => {
    for (const system of ['wsl2', 'linux', 'macos', 'windows', 'other']) expect(OpenRigInfraSchema.parse({ at, failed: [], system }).system).toBe(system);
    expect(OpenRigInfraSchema.parse({ at, failed: [], system: 'Linux 6.6.0-microsoft' }).system).toBeUndefined();
    expect(OpenRigInfraSchema.parse({ at, failed: [] }).system).toBeUndefined();
  });
  it('reads a value it does not know as unknown, never refusing the message', () => {
    const infra = OpenRigInfraSchema.parse({
      at, failed: [], supervision: { kind: 'from-the-future', unitInstalled: true }, daemon: { state: 'later' }, tmux: { state: 'later', inLedge: null },
      health: { findings: [{ id: 'f', detector: 'd', severity: 'later', status: 'later', summary: 's' }], stuckOpen: null }
    });
    expect(infra.supervision?.kind).toBe('unknown');
    expect(infra.daemon?.state).toBe('unknown');
    expect(infra.tmux?.state).toBe('unknown');
    expect(infra.health?.findings[0]).toMatchObject({ severity: 'info', status: 'indeterminate' });
  });

  it('takes an answer with only `at` and `failed`, and an answer with only an error', () => {
    const answers = [
      { type: 'openrig.infraState', requestId: 'r', infra: { at, failed: ['tmux'] } },
      { type: 'openrig.infraState', requestId: 'r', machineId: 'server', error: 'offline' },
      { type: 'openrig.logText', requestId: 'r', text: 'a line' },
      { type: 'openrig.logText', requestId: 'r', error: 'no log' }
    ];
    for (const m of answers) expect(ServerMessageSchema.parse(m)).toEqual(m);
  });
});
