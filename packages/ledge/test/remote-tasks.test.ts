import { describe, it, expect } from 'vitest';
import { externalId } from '@ledge/protocol';
import { OUT_TTL_MS } from '../src/daemon/remote/outbox.js';
import { T0, flush, mk, setClock, side, pair, send, task } from './remote-pair.js';

const DAY = 24 * 3600 * 1000;
const later = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

/** Tasks across machines (#81 lot 2, spec §5.6): Nova on the PC, Otto and Vic on the VM it declares. */
describe('cross-machine tasks: the giver\'s copy here, the task there', () => {
  it('gives Otto a task from the PC; his take and his result come back to the copy and to Nova', async () => {
    const t = pair();
    await flush();
    const given = await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'relire la PR', text: 'la #81' });
    const copy = given.task!;
    expect(copy).toMatchObject({ state: 'open', giver: 'c1', ownerName: 'VM:Otto', ownerMachine: { name: 'VM' } });
    const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
    expect(there).toMatchObject({ owner: 'o1', giverName: 'PC:Nova', title: 'relire la PR', text: 'la #81', giverMachine: { daemonId: t.pc.state.daemonId, name: 'PC' } });
    expect(t.vm.typed.some(([id, text]) => id === 'o1' && text.includes('Tâche de PC:Nova'))).toBe(true);

    expect((await task(t.vm, { by: 'o1', op: 'take', task: there.id })).task?.state).toBe('taken');
    await flush();
    expect(t.pc.tasks.get(copy.id)).toMatchObject({ state: 'taken', ownerName: 'VM:Otto' });
    expect((await task(t.vm, { by: 'o1', op: 'done', task: there.id, text: 'rien à redire' })).task?.state).toBe('done');
    await flush();
    expect(t.pc.tasks.get(copy.id)).toMatchObject({ state: 'done', result: 'rien à redire' });
    expect(t.pc.typed.filter(([id, text]) => id === 'c1' && text.includes('terminée par VM:Otto'))).toHaveLength(1);
    // Nothing of this is typed on the VM as if a local session had given it.
    expect(t.vm.typed.some(([, text]) => text.includes('terminée'))).toBe(false);
  });

  it('keeps a give while the VM is down, delivers it at the next link, and a resend makes no second task', async () => {
    const t = pair();
    await flush();
    t.down(); await flush();
    const given = await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'en attente' });
    expect(given).toMatchObject({ task: { state: 'open' }, held: { machine: 'VM', why: 'down' } });
    // The link comes back with the copy still open: asking the VM about it before the give arrives would close it wrongly.
    await t.up(); await flush();
    expect(t.vm.tasks.all().filter(x => x.giverMachine?.task === given.task!.id)).toHaveLength(1);
    expect(t.pc.tasks.get(given.task!.id)).toMatchObject({ state: 'open', ownerName: 'VM:Otto' });
    t.net.ws!.close(); await t.retry(); await flush();
    expect(t.vm.tasks.all().filter(x => x.giverMachine?.task === given.task!.id)).toHaveLength(1);
  });

  it('cancels from the PC: the copy closes at once and Otto is told to stop', async () => {
    const t = pair();
    await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'inutile' })).task!;
    const r = await task(t.pc, { by: 'c1', op: 'cancel', task: copy.id, text: 'plus besoin' });
    expect(r.task).toMatchObject({ state: 'refused', result: 'plus besoin' });
    await flush();
    expect(t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)).toMatchObject({ state: 'refused', result: 'plus besoin' });
    expect(t.vm.typed.some(([id, text]) => id === 'o1' && text.includes('annulée par PC:Nova'))).toBe(true);
  });

  it('cancels a give made while the VM was down: the task never stays open there', async () => {
    const t = pair();
    await flush();
    t.down(); await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'annulée en route' })).task!;
    await task(t.pc, { by: 'c1', op: 'cancel', task: copy.id, text: 'finalement non' });
    // The link comes back: the give, then the cancel, while the give still waits for its seat check there.
    await t.up(); await flush();
    const there = t.vm.tasks.all().filter(x => x.giverMachine?.task === copy.id);
    expect(there).toHaveLength(1);
    expect(there[0]).toMatchObject({ state: 'refused', result: 'finalement non' });
    expect(t.pc.tasks.get(copy.id)?.state).toBe('refused');
    expect(t.vm.typed.some(([id, text]) => id === 'o1' && text.includes('annulée par PC:Nova'))).toBe(true);
  });

  it('lets the owner answer its giver though the give\'s ack was lost, and no other session (D4)', async () => {
    const t = pair();
    await flush();
    t.net.dropAcksFromVm = 1;
    const given = await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'ack perdu' });
    expect(given.held).toMatchObject({ why: 'late' });
    expect((await send(t.vm, 'o1', 'PC:Nova', 'reçue, une question')).outcome).toBe('accepted');
    await flush();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('reçue, une question'))).toBe(true);
    // A new session taking Otto's name has no task there: the VM refuses it.
    t.vm.store.upsert(mk('o9', 'Otto'));
    expect(await send(t.vm, 'o9', 'PC:Nova', 'homonyme')).toMatchObject({ outcome: 'refused', code: 'no_contact' });
    expect(t.pc.typed.some(([, text]) => text.includes('homonyme'))).toBe(false);
  });

  it('lets the new owner after a pass there answer the giver, also before the give\'s ack, and keeps it as owner', async () => {
    for (const lost of [0, 1]) {
      const t = pair();
      await flush();
      t.net.dropAcksFromVm = lost;
      const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: `passée ${lost}` })).task!;
      const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
      expect((await task(t.vm, { by: 'o1', op: 'pass', task: there.id, to: 'Vic' })).task?.owner).toBe('v2');
      await flush();
      expect((await send(t.vm, 'v2', 'PC:Nova', `Vic répond ${lost}`)).outcome).toBe('accepted');
      // The give's ack, late, names Otto: the copy keeps the owner the pass made.
      t.net.ws!.close(); await t.retry(); await flush();
      expect(t.pc.tasks.get(copy.id)).toMatchObject({ ownerName: 'VM:Vic' });
      expect(t.pc.tasks.get(copy.id)!.owner.endsWith(':v2')).toBe(true);
      expect((await send(t.vm, 'v2', 'PC:Nova', `encore ${lost}`)).outcome).toBe('accepted');
    }
  });

  it('lets the new owner after a pass answer a task given by id, before the lost ack and change, and no homonym', async () => {
    const t = pair();
    await flush();
    t.net.dropAcksFromVm = 1;
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:o1', title: 'donnée par id' })).task!;
    expect(copy.ownerName).toBe('VM:o1');
    const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
    t.net.dropItemsFromVm = 1;
    expect((await task(t.vm, { by: 'o1', op: 'pass', task: there.id, to: 'Vic' })).task?.owner).toBe('v2');
    await flush();
    expect((await send(t.vm, 'v2', 'PC:Nova', 'Vic répond')).outcome).toBe('accepted');
    await flush();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('Vic répond'))).toBe(true);
    // Otto no longer owns it, and a new session taking Otto's name never did: the VM refuses both.
    t.vm.store.upsert(mk('o9', 'Otto'));
    expect(await send(t.vm, 'o9', 'PC:Nova', 'homonyme')).toMatchObject({ outcome: 'refused', code: 'no_contact' });
    expect(t.pc.typed.some(([, text]) => text.includes('homonyme'))).toBe(false);
  });

  it('lets the owner\'s state win when a cancel crosses a done', async () => {
    const t = pair();
    await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'course' })).task!;
    const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
    t.down(); await flush();
    await task(t.vm, { by: 'o1', op: 'done', task: there.id, text: 'fini avant' });
    await task(t.pc, { by: 'c1', op: 'cancel', task: copy.id });
    await t.up(); await flush();
    expect(t.vm.tasks.get(there.id)).toMatchObject({ state: 'done', result: 'fini avant' });
    expect(t.pc.tasks.get(copy.id)).toMatchObject({ state: 'done', result: 'fini avant' });
  });

  it('brings a change lost on the way at the next link, once', async () => {
    const t = pair();
    await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'perdue en route' })).task!;
    const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
    t.net.dropItemsFromVm = 1;
    await task(t.vm, { by: 'o1', op: 'done', task: there.id, text: 'fait' });
    await flush();
    expect(t.pc.tasks.get(copy.id)?.state).toBe('open');
    // The next link resends the change and asks about the open copy: both say done, Nova hears it once.
    t.net.ws!.close(); await t.retry(); await flush();
    expect(t.pc.tasks.get(copy.id)).toMatchObject({ state: 'done', result: 'fait' });
    expect(t.pc.typed.filter(([id, text]) => id === 'c1' && text.includes('terminée par VM:Otto'))).toHaveLength(1);
  });

  it('closes a copy the VM no longer has, its result expired there before it came back', async () => {
    const t = pair();
    await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'oubliée' })).task!;
    const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
    t.down(); await flush();
    await task(t.vm, { by: 'o1', op: 'done', task: there.id, text: 'trop tard' });
    setClock(later(91 * DAY));
    await new Promise(r => setTimeout(r, 30));
    // Any save on the VM keeps closed tasks of another machine's givers 90 days (D3): this one goes.
    await task(t.vm, { by: 'v2', op: 'give', to: 'Otto', title: 'locale' });
    expect(t.vm.tasks.get(there.id)).toBeUndefined();
    await t.up(); await flush();
    expect(t.pc.tasks.get(copy.id)).toMatchObject({ state: 'dropped' });
    expect(t.pc.tasks.get(copy.id)!.log.at(-1)!.what).toContain('expirée sur VM');
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('expirée sur VM'))).toBe(true);
    // Why, for lot 3's warning: its code, the address it was given to and its machine.
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('code="task_expired" address="VM:Otto" machine="VM"'))).toBe(true);
  });

  it('closes a copy whose give never left in 7 days, and tells its giver why with its code', async () => {
    const t = pair();
    await flush();
    t.down(); await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'jamais partie' })).task!;
    setClock(later(OUT_TTL_MS + 1000));
    await new Promise(r => setTimeout(r, 30)); await flush();
    expect(t.pc.tasks.get(copy.id)?.state).toBe('dropped');
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('code="expired" address="VM:Otto" machine="VM" days="7"'))).toBe(true);
  });

  it('refuses a task to an OpenRig seat of the other machine (D7), and closes its copy', async () => {
    const t = pair();
    await flush();
    t.vm.seats.add('Otto');
    const r = await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'pour un siège' });
    expect(r).toMatchObject({ code: 'task_seat_remote' });
    expect(t.vm.tasks.all()).toHaveLength(0);
    expect(t.pc.tasks.all()).toMatchObject([{ state: 'refused', ownerMachine: { name: 'VM' } }]);
  });

  it('never passes a task to another machine, nor a copy', async () => {
    const t = pair();
    await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'reste ici' })).task!;
    const there = t.vm.tasks.all().find(x => x.giverMachine?.task === copy.id)!;
    expect((await task(t.vm, { by: 'o1', op: 'pass', task: there.id, to: 'PC:Pim' })).reason).toContain('ne passe pas à une autre machine');
    expect((await task(t.pc, { by: 'c1', op: 'pass', task: copy.id, to: 'Pim' })).reason).toContain('ne passe pas à une autre machine');
    expect((await task(t.pc, { by: 'c1', op: 'done', task: copy.id })).reason).toBeDefined();
  });

  it('takes a change only for a copy given to that very machine', async () => {
    const t = pair();
    await flush();
    const copy = (await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'à la VM' })).task!;
    const entry = { at: later(1000), by: 'Otto', what: 'terminée', op: 'done' as const };
    expect(t.pc.tasks.applyChange('out:nas', { task: copy.id, state: 'done', ownerName: 'Otto', result: 'faux', entry })).toBeUndefined();
    expect(t.pc.tasks.get(copy.id)?.state).toBe('open');
    const local = (await task(t.pc, { by: 'c1', op: 'give', to: 'Pim', title: 'locale' })).task!;
    expect(t.pc.tasks.applyChange(copy.ownerMachine!.link, { task: local.id, state: 'done', ownerName: 'Otto', entry })).toBeUndefined();
  });

  it('answers a program\'s retried give (--id) with its first copy, and names it outside Ledge on the VM', async () => {
    const t = pair();
    await flush();
    const by = externalId('gw');
    const first = await task(t.pc, { by, external: 'gw', op: 'give', to: 'VM:Otto', title: 'depuis gw', rid: `${by}:k1` });
    const again = await task(t.pc, { by, external: 'gw', op: 'give', to: 'VM:Otto', title: 'depuis gw', rid: `${by}:k1` });
    expect(again.task?.id).toBe(first.task?.id);
    const there = t.vm.tasks.all().filter(x => x.giverMachine?.task === first.task!.id);
    expect(there).toHaveLength(1);
    expect(there[0]!.giverName).toBe('gw (hors Ledge, PC)');
  });

  it('lets the owner of a task write to its giver, and no one else (D4)', async () => {
    const t = pair();
    await flush();
    await task(t.pc, { by: 'c1', op: 'give', to: 'VM:Otto', title: 'une question' });
    expect((await send(t.vm, 'o1', 'PC:Nova', 'une précision ?')).outcome).toBe('accepted');
    await flush();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('une précision ?'))).toBe(true);
    expect(await send(t.vm, 'v2', 'PC:Nova', 'moi aussi')).toMatchObject({ outcome: 'refused', code: 'no_contact' });
  });
});

describe('cross-machine identity: accepting the new daemon', () => {
  async function changed() {
    const t = pair();
    await flush();
    t.down(); await flush();
    await send(t.pc, 'c1', 'VM:Otto', 'attendu');
    t.vm = side('VM'); // another install: a new daemon id
    t.vm.store.upsert(mk('o1', 'Otto'));
    await t.up();
    expect(t.pc.hub.status()[0]).toMatchObject({ state: 'identity', identity: { was: { name: 'VM' }, now: { name: 'VM' } } });
    return t;
  }
  it('sends what waited to the new daemon (send)', async () => {
    const t = await changed();
    expect(t.pc.hub.acceptIdentity('VM', 'send')).toEqual({ ok: true, sent: 1, dropped: 0 });
    await t.retry(); await flush();
    expect(t.pc.hub.status()[0]!.state).toBe('linked');
    expect(t.vm.typed.some(([id, text]) => id === 'o1' && text.includes('attendu'))).toBe(true);
  });
  it('drops what waited and tells its sender why (drop)', async () => {
    const t = await changed();
    expect(t.pc.hub.acceptIdentity('VM', 'drop')).toEqual({ ok: true, sent: 0, dropped: 1 });
    await flush();
    expect(t.pc.typed.some(([id, text]) => id === 'c1' && text.includes('code="identity"') && text.includes('machine="VM"'))).toBe(true);
    await t.retry(); await flush();
    expect(t.vm.typed.some(([, text]) => text.includes('attendu'))).toBe(false);
    expect(t.pc.hub.acceptIdentity('VM', 'send')).toMatchObject({ ok: false, code: 'identity_none' });
  });
});
