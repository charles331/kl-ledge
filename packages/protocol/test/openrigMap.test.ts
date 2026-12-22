import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, DaemonInfoSchema, ServerMessageSchema } from '../src/messages.js';
import { OpenRigMapSchema, PhoneClientMessageSchema } from '../src/index.js';

const map = {
  at: 1, stale: true,
  teams: [{ rig: 'team', status: 'running', seats: [{ seat: 'dev-back@team', name: 'dev.back', runtime: 'codex', model: 'gpt-5.6', status: 'running', activity: 'idle', stopped: false, attention: true }],
    links: [{ from: 'lead@team', to: 'dev-back@team', kind: 'delegates_to' }] }],
  tasks: [{ id: 'q1', title: 'Wire it', from: 'lead@team', to: 'dev-back@team', state: 'blocked', kind: 'held', since: 1, until: 2, card: 'c1' }]
};

describe('#164 the messages of the map', () => {
  it('round-trips the ask, the map and an answer with only an error, and keeps the capability', () => {
    const ask = { type: 'openrig.map', requestId: 'r1', machineId: 'server' };
    expect(ClientMessageSchema.parse(ask)).toEqual(ask);
    for (const m of [{ type: 'openrig.mapState', requestId: 'r1', map }, { type: 'openrig.mapState', requestId: 'r1', machineId: 'server', error: 'stopped' }]) expect(ServerMessageSchema.parse(m)).toEqual(m);
    expect(DaemonInfoSchema.parse({ version: '1', install: 'npm', systemd: true, openrigMap: true }).openrigMap).toBe(true);
  });

  it('drops a kind it does not know and keeps a state or a link it does not know, never refusing the map', () => {
    const got = OpenRigMapSchema.parse({ ...map, teams: [{ ...map.teams[0], links: [{ from: 'a@t', to: 'b@t', kind: 'later' }] }], tasks: [{ ...map.tasks[0], kind: 'later', state: 'later' }] });
    expect(got.tasks[0]).toMatchObject({ id: 'q1', state: 'later' });
    expect(got.tasks[0]!.kind).toBeUndefined();
    expect(got.teams[0]!.links[0]!.kind).toBe('later');
  });

  it('is not one of the phone\'s messages', () => {
    expect(PhoneClientMessageSchema.safeParse({ type: 'openrig.map', requestId: 'r1' }).success).toBe(false);
  });
});
