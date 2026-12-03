import { describe, it, expect } from 'vitest';
import { IN_TTL_MS, OUT_TTL_MS } from '../src/daemon/remote/outbox.js';
import { T0, clock, setClock, flush, mk, msg, side, pair, send } from './remote-pair.js';
describe('cross-machine hub: two daemons over an in-memory link', () => {
  it('takes an answer to a message delivered there whose ack is late or lost, by the rid it answers', async () => {
    const t = pair();
    await flush();
    t.net.dropAcksFromVm = 1;
    expect((await send(t.pc, 'c1', 'VM:Otto', 'bonjour')).outcome).toBe('held');
    expect(t.vm.typed.some(([, text]) => text.includes('bonjour'))).toBe(true);
    expect((await send(t.vm, 'o1', 'PC:Nova', 'réponse valide')).outcome).toBe('accepted');
    await flush();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('réponse valide'))).toBe(true);
    // Another PC session's pending message proves nothing for Nova: the answer must name Nova's own message.
    expect((await send(t.vm, 'o1', 'PC:Pim', 'pas à toi')).outcome).toBe('refused');
  });
  it('takes such an answer from the session renamed since it took the message, not from a new one with its old name', async () => {
    const t = pair();
    await flush();
    t.net.dropAcksFromVm = 1;
    expect((await send(t.pc, 'c1', 'VM:Otto', 'bonjour')).outcome).toBe('held');
    t.vm.store.upsert(mk('o1', 'Renamed'));
    t.vm.store.upsert(mk('v2', 'Otto'));
    expect(await send(t.vm, 'v2', 'PC:Nova', 'pas moi')).toMatchObject({ outcome: 'refused', code: 'no_contact' });
    expect((await send(t.vm, 'o1', 'PC:Nova', 'réponse renommée')).outcome).toBe('accepted');
    await flush();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('réponse renommée'))).toBe(true);
    expect(t.pc.typed.some(([, text]) => text.includes('pas moi'))).toBe(false);
  });
  it('takes the rid an answer names only for a message from that session to that very session', async () => {
    const t = pair();
    await flush();
    t.net.dropAcksFromVm = 1;
    expect((await send(t.pc, 'c1', 'VM:Otto', 'bonjour', 'r-late')).outcome).toBe('held');
    // A VM that would let Vic answer with Nova's pending message to Otto: the PC still refuses it.
    t.vm.state.contact(`in:${t.pc.state.daemonId}`, { name: 'Vic', id: 'v2' }, { name: 'Nova', id: 'c1' }, clock, 'r-late');
    expect(await send(t.vm, 'v2', 'PC:Nova', 'intrus')).toMatchObject({ outcome: 'refused', code: 'no_contact' });
    expect(t.pc.typed.some(([, text]) => text.includes('intrus'))).toBe(false);
  });
  it('opens no contact for a message refused there: no session may answer it (D4)', async () => {
    const t = pair();
    t.vm.store.upsert(mk('v2', 'Otto'));
    await flush();
    expect((await send(t.pc, 'c1', 'VM:Otto', 'bonjour')).outcome).toBe('refused');
    expect((await send(t.vm, 'v2', 'PC:Nova', 'unasked')).outcome).toBe('refused');
    expect((await send(t.vm, 'o1', 'PC:Nova', 'unasked')).outcome).toBe('refused');
  });
  it('keeps the contact to the very session written to, not another one taking its name (D4)', async () => {
    const t = pair();
    await flush();
    expect((await send(t.pc, 'c1', 'VM:Otto', 'bonjour')).outcome).toBe('accepted');
    t.vm.store.upsert(mk('v2', 'Otto'));
    expect((await send(t.vm, 'v2', 'PC:Nova', 'unasked')).outcome).toBe('refused');
    // The PC checks it too: a VM that let it through would still be refused there.
    t.vm.state.contact(`in:${t.pc.state.daemonId}`, { name: 'Otto', id: 'v2' }, { name: 'Nova', id: 'c1' }, clock);
    const late = await send(t.vm, 'v2', 'PC:Nova', 'unasked');
    expect(late).toMatchObject({ outcome: 'refused', code: 'no_contact' });
    expect(t.pc.typed.some(([, text]) => text.includes('unasked'))).toBe(false);
    expect((await send(t.vm, 'o1', 'PC:Nova', 'réponse')).outcome).toBe('accepted');
  });
  it('lets a session reached by its id answer the one that wrote, on both machines', async () => {
    const t = pair();
    await flush();
    expect((await send(t.pc, 'c1', 'VM:o1', 'bonjour')).outcome).toBe('accepted');
    expect((await send(t.vm, 'o1', 'PC:Nova', 'réponse')).outcome).toBe('accepted');
  });
  it('never acks a resend before the first one\'s effect is on disk', async () => {
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    const t = pair({ flushLocal: () => gate });
    await flush();
    expect((await send(t.pc, 'c1', 'VM:Otto', 'durable', 'r-flush')).outcome).toBe('held');
    t.net.ws!.close();
    await t.retry();
    const waitingBeforeFlush = t.pc.hub.status()[0]!.waiting;
    finish();
    expect(waitingBeforeFlush).toBe(1);
    // Once it is on disk, the answer goes on the link the PC has now, and the message is typed once.
    await flush();
    expect(t.pc.hub.status()[0]!.waiting).toBe(0);
    expect(t.vm.typed.filter(([, text]) => text.includes('durable'))).toHaveLength(1);
  });
  it('never acks while the receiver cannot write its journal', async () => {
    let disk = false;
    const t = pair({ flushLocal: async () => { if (!disk) throw new Error('disk failed'); } });
    await flush();
    expect((await send(t.pc, 'c1', 'VM:Otto', 'durable', 'r-disk')).outcome).toBe('held');
    expect(t.pc.hub.status()[0]!.waiting).toBe(1);
    t.net.ws!.close();
    await t.retry();
    expect(t.pc.hub.status()[0]!.waiting).toBe(1);
    // The disk back, the next resend is acked from the effect already made: typed once, not twice.
    disk = true;
    t.net.ws!.close();
    await t.retry();
    expect(t.pc.hub.status()[0]!.waiting).toBe(0);
    expect(t.vm.typed.filter(([, text]) => text.includes('durable'))).toHaveLength(1);
  });
  it('takes an answer written within 30 days back to a PC away for 31', async () => {
    const t = pair();
    await flush();
    await send(t.pc, 'c1', 'VM:Otto', 'bonjour');
    t.down();
    await flush();
    setClock(new Date(Date.parse(T0) + 29 * 24 * 3600 * 1000).toISOString());
    expect((await send(t.vm, 'o1', 'PC:Nova', 'réponse valide')).outcome).toBe('held');
    setClock(new Date(Date.parse(T0) + 31 * 24 * 3600 * 1000).toISOString());
    await t.up();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('réponse valide'))).toBe(true);
  });
  it('carries a message to VM:Otto, typed with the address to answer at, and the reply back to PC:Nova', async () => {
    const { pc, vm } = pair();
    await flush();
    expect(pc.hub.status()[0]).toMatchObject({ address: 'VM', direction: 'out', state: 'linked' });
    const ack = await send(pc, 'c1', 'VM:Otto', 'bonjour Otto');
    expect(ack.outcome).toBe('accepted');
    await flush();
    expect(vm.typed[0]![0]).toBe('o1');
    expect(vm.typed[0]![1]).toContain('from="PC:Nova"');
    expect(vm.typed[0]![1]).toContain('bonjour Otto');
    const reply = await send(vm, 'o1', 'PC:Nova', 'merci');
    expect(reply.outcome).toBe('accepted');
    await flush();
    expect(pc.typed[0]![0]).toBe('c1');
    expect(pc.typed[0]![1]).toContain('from="VM:Otto"');
    // Each side's `who`: the PC sees VM's sessions, the VM its contacts on the PC.
    expect(pc.hub.status()[0]!.rows.map(r => r.name).sort()).toEqual(['Otto', 'Vic']);
    expect(vm.hub.status()[0]).toMatchObject({ address: 'PC', direction: 'in', state: 'linked', rows: [{ name: 'Nova' }] });
  });

  it('refuses a reply from a session nobody wrote to (D4), on the VM and again on the PC', async () => {
    const { pc, vm } = pair();
    await flush();
    await send(pc, 'c1', 'VM:Otto');
    const ack = await send(vm, 'v2', 'PC:Nova');
    expect(ack).toMatchObject({ outcome: 'refused', code: 'no_contact', args: { to: 'Nova' } });
    expect(pc.typed).toEqual([]);
    // A contact past its 30 days is refused too.
    setClock(new Date(Date.parse(T0) + 31 * 24 * 3600 * 1000).toISOString());
    expect((await send(vm, 'o1', 'PC:Nova')).code).toBe('no_contact');
  });

  it('holds a message while the VM is down and delivers it when the link comes back, once', async () => {
    const t = pair();
    await flush();
    t.down(); await flush();
    const ack = await send(t.pc, 'c1', 'VM:Otto', 'tu es là ?');
    expect(ack).toMatchObject({ outcome: 'held', code: 'held_down' });
    expect(t.pc.hub.status()[0]).toMatchObject({ state: 'unreachable', waiting: 1 });
    await t.up();
    expect(t.vm.typed.filter(([, x]) => x.includes('tu es là')).length).toBe(1);
    expect(t.pc.hub.status()[0]).toMatchObject({ state: 'linked', waiting: 0 });
  });

  it('keeps the VM\'s reply while the PC is off and gives it at the PC\'s next link', async () => {
    const t = pair();
    await flush();
    await send(t.pc, 'c1', 'VM:Otto');
    setClock('2026-12-02T21:00:00.000Z');
    t.down(); await flush();
    // « injoignable depuis » the moment the link was lost, not since the PC first said hello.
    expect(t.vm.hub.status().find(m => m.direction === 'in')).toMatchObject({ address: 'PC', state: 'unreachable', since: clock });
    const ack = await send(t.vm, 'o1', 'PC:Nova', 'résultat');
    expect(ack).toMatchObject({ outcome: 'held', code: 'held_down' });
    await t.up();
    expect(t.pc.typed.some(([id, x]) => id === 'c1' && x.includes('résultat'))).toBe(true);
  });

  it('does not type a resend twice when the ack was lost', async () => {
    const t = pair();
    await flush();
    t.net.dropAcksFromVm = 1;
    const ack = await send(t.pc, 'c1', 'VM:Otto', 'une seule fois');
    expect(ack).toMatchObject({ outcome: 'held', code: 'held_late' });
    expect(t.pc.hub.status()[0]!.waiting).toBe(1);
    // The link drops and comes back: the item is sent again, answered from the VM's dedup.
    t.net.ws!.close(); await t.retry();
    expect(t.vm.typed.filter(([, x]) => x.includes('une seule fois')).length).toBe(1);
    expect(t.pc.hub.status()[0]!.waiting).toBe(0);
  });

  it('blocks sends when another daemon answers on the entry', async () => {
    const t = pair();
    await flush();
    t.down(); await flush();
    t.vm = side('VM'); // another install: a new daemon id
    await t.up();
    const st = t.pc.hub.status()[0]!;
    expect(st.state).toBe('identity');
    expect(st.identity?.was).not.toBe(st.identity?.now);
    expect((await send(t.pc, 'c1', 'VM:Otto')).code).toBe('machine_identity');
  });

  it('tells the sender when a held message expires after 7 days, or its machine is removed', async () => {
    const t = pair();
    await flush();
    t.down(); await flush();
    await send(t.pc, 'c1', 'VM:Otto', 'perdu');
    setClock(new Date(Date.parse(T0) + OUT_TTL_MS + 1000).toISOString());
    // Written a week later, this one is not past its own week.
    await send(t.pc, 'c1', 'VM:Otto', 'retiré', 'r-later');
    await new Promise(r => setTimeout(r, 30)); await flush();
    expect(t.pc.hub.status()[0]!.waiting).toBe(1);
    const notices = () => t.pc.typed.filter(([id, x]) => id === 'c1' && x.includes('<ledge-notice'));
    expect(notices().some(([, x]) => x.includes('perdu') && x.includes('pendant 7 jours'))).toBe(true);
    // The wait in days, for the fronts' « injoignable depuis {days} jours » (lot 3).
    expect(notices().some(([, x]) => x.includes('perdu') && x.includes('code="expired" machine="VM" days="7"'))).toBe(true);
    expect(t.pc.hub.status()[0]!.expired).toBe(1);
    t.pc.hub.machinesChanged([t.machines[0]!]);
    await flush();
    expect(notices().some(([, x]) => x.includes('retiré') && x.includes('retirée de tes machines'))).toBe(true);
  });

  it('tells a VM sender its message to the declaring PC expired after 30 days, not 7, with those days', async () => {
    const t = pair();
    await flush();
    await send(t.pc, 'c1', 'VM:Otto', 'bonjour');
    await flush();
    t.down(); await flush();
    expect((await send(t.vm, 'o1', 'PC:Nova', 'en attente')).outcome).toBe('held');
    const notices = () => t.vm.typed.filter(([id, x]) => id === 'o1' && x.includes('<ledge-notice'));
    setClock(new Date(Date.parse(T0) + OUT_TTL_MS + 1000).toISOString());
    await new Promise(r => setTimeout(r, 30)); await flush();
    expect(notices()).toHaveLength(0);
    setClock(new Date(Date.parse(T0) + IN_TTL_MS + 1000).toISOString());
    await new Promise(r => setTimeout(r, 30)); await flush();
    expect(notices().some(([, x]) => x.includes('en attente') && x.includes('pendant 30 jours') && x.includes('code="expired" machine="PC" days="30"'))).toBe(true);
  });

  it('gives a failure on the VM back to the PC sender as a notice', async () => {
    const t = pair();
    await flush();
    t.vm.answer = async () => 'no terminal';
    await send(t.pc, 'c1', 'VM:Otto', 'échoue');
    await flush();
    expect(t.pc.typed.some(([id, x]) => id === 'c1' && x.includes('<ledge-notice to="VM:Otto"') && x.includes('no terminal'))).toBe(true);
  });

  it('resolves addresses: local, unknown machines, an old remote, a name elsewhere', async () => {
    const t = pair();
    await flush();
    t.net.up = false; t.net.failWith = { state: 'old', version: '0.72.0' };
    t.net.ws?.close(); await flush(); await t.retry();
    expect(await send(t.pc, 'c1', 'local:Pim')).toMatchObject({ outcome: 'accepted' });
    expect(await send(t.pc, 'c1', 'PC:Pim')).toMatchObject({ outcome: 'accepted' });
    expect(await send(t.pc, 'c1', 'NAS:Otto')).toMatchObject({ outcome: 'refused', code: 'machine_unknown', args: { known: 'VM' } });
    expect(await send(t.pc, 'c1', 'vm:Otto')).toMatchObject({ outcome: 'refused', code: 'machine_old', args: { version: '0.72.0' } });
    t.net.up = true; t.net.failWith = undefined; await t.retry();
    const local = t.pc.box.submit(msg('c1', 'Otto'));
    expect(t.pc.hub.hint('Otto', local)).toMatchObject({ code: 'name_elsewhere', args: { remote: 'VM:Otto' } });
  });
});

