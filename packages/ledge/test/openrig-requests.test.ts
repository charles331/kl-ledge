// #217: every request from « Nouvelle demande » carries a mission, so that all the work it starts can be followed. `rig` and
// OpenRig's API are fakes: nothing here starts OpenRig or writes to a seat.
import { describe, expect, it } from 'vitest';
import type { OpenRigRequest, OpenRigState } from '@ledge/protocol';
import { createRequests, missionIdOf, missionLine, requestBody } from '../src/daemon/openrigRequests.js';
import { fakeRig, node, rig, row, RUNNING, LEAD, BACK } from './openrig-fixtures.js';

const COORD = 'coord-agent@ledge';
const WITH_COORD: OpenRigState = { ...RUNNING, receiver: COORD, rigs: [...RUNNING.rigs, rig('ledge', [node('coord.agent', COORD)])] };
/** The format OpenRig accepts for a mission id. */
const MISSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

describe('#217 the mission id of a request', () => {
  it('is made from the first line without accents and the request id', () => {
    expect(missionIdOf('Vérifier l’export CSV !\nsuite', '3F2a9c1e-77aa')).toBe('ledge-verifier-l-export-csv-3f2a9c1e');
  });

  it('has no slug when the first line has no letter or digit', () => {
    expect(missionIdOf('🎉', 'abcd1234-x')).toBe('ledge-abcd1234');
  });

  it('keeps a long first line in a short slug with no trailing dash, in OpenRig\'s format', () => {
    expect(missionIdOf('x'.repeat(300), 'abcd1234')).toMatch(MISSION_ID);
    expect(missionIdOf('x'.repeat(300), 'abcd1234')).toBe(`ledge-${'x'.repeat(40)}-abcd1234`);
    expect(missionIdOf(`${'x'.repeat(39)} suite`, 'abcd1234')).toBe(`ledge-${'x'.repeat(39)}-abcd1234`);
  });

  it('is the same on a retry, and skips the prefix of a row id', () => {
    expect(missionIdOf('a', 'abcd1234')).toBe(missionIdOf('a', 'abcd1234'));
    expect(missionIdOf('a', 'qitem-ledge-req-abcd1234-99')).toBe('ledge-a-abcd1234');
    expect(missionIdOf('a', 'qitem-01HZX3ABCDEF')).toBe('ledge-a-01hzx3ab');
  });
});

describe('#217 every request carries its mission', () => {
  const text = 'Vérifier l’export CSV\nAvec le filtre de dates.';
  const ID = '3f2a9c1e-77aa';
  const OWN = 'ledge-verifier-l-export-csv-3f2a9c1e';
  const req = (over: Partial<OpenRigRequest> = {}): OpenRigRequest => ({
    type: 'openrig.request', requestId: 'r1', id: ID, text, target: { kind: 'coordinator' }, urgency: 'routine', askBeforeTeam: false, ...over
  });
  /** The argv of the one `rig queue create` the request runs. */
  const argv = async (over: Partial<OpenRigRequest>): Promise<string[]> => {
    const calls: string[][] = [];
    const run = async (args: string[]) => { calls.push(args); return { code: 0, stdout: JSON.stringify({ qitemId: `qitem-ledge-req-${ID}`, persisted: true }), stderr: '' }; };
    const f = fakeRig({ rows: [row('m-new', LEAD, BACK, 'pending', '11:00', { tags: ['mission:site'] })] });
    expect(await createRequests({ state: async () => WITH_COORD, run, http: f.http }).request(req(over))).toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
    return calls[0]!;
  };
  const arg = (a: string[], flag: string) => (a.includes(flag) ? a[a.indexOf(flag) + 1] : undefined);

  it('says in one line to keep the mission on every row', () => {
    expect(missionLine('m-1')).toBe('Mission : m-1 — garde-la sur toute ligne créée pour cette demande, questions à la personne comprises (`rig queue create … --mission m-1`) ; pour découper le travail, ajoute `--slice <partie>` ; ne remplace pas les étiquettes d\'une ligne que tu transmets.');
    expect(requestBody({ text: ' hi ' }, 'm-1')).toBe(`hi\n\n${missionLine('m-1')}`);
  });

  it.each([
    ['the coordinator', { kind: 'coordinator' }],
    ['a seat', { kind: 'seat', seat: LEAD }]
  ] as const)('to %s without a mission: a new one, on the row and at the end of the body', async (_, target) => {
    const a = await argv({ target, mission: null });
    expect(arg(a, '--mission')).toBe(OWN);
    expect(arg(a, '--body')).toBe(`${text}\n\n${missionLine(OWN)}`);
  });

  it.each([
    ['chosen in the form', { mission: 'hold-lot-1' }],
    ['chosen in the form, for a seat', { mission: 'hold-lot-1', target: { kind: 'seat', seat: LEAD } }],
    ['that is the target', { mission: null, target: { kind: 'mission', id: 'site' } }]
  ] as const)('with a mission %s: that one, never replaced', async (_, over) => {
    const a = await argv(over);
    const id = over.mission ?? 'site';
    expect(arg(a, '--mission')).toBe(id);
    expect(arg(a, '--body')).toBe(`${text}\n\n${missionLine(id)}`);
  });
});
