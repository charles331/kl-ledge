import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import WebSocket from 'ws';
import type { ThreadItem } from '@ledge/protocol';
import { daemonStore } from '@ledge/fleet';
import { createMockDaemon, fakeSession } from '@ledge/fleet/test/mockDaemon';
import { App } from '../src/App';
import { loadIde } from '../src/ide/lazy';
import { createDesktopFleet } from '../src/fleet/useFleet';
import { loadWorkspace } from '../src/session/lazy';
import { listSessions, PROJECTS, seedAtelier, type MockDaemon, unfoldPast } from './helpers';

const daemons: MockDaemon[] = [];
afterEach(async () => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView; cleanup(); localStorage.clear(); for (const d of daemons.splice(0)) await d.close(); });

const thread = () => within(screen.getByRole('tabpanel', { name: 'Fil de la session' }));
const at = (s: number) => new Date(Date.now() - 600_000 + s * 1000).toISOString();

const prompt = (id: string, s: number, turn: number, text: string): ThreadItem => ({ kind: 'prompt', id, at: at(s), turn, text });
const sent = (id: string, s: number, turn: number, extra: Partial<Extract<ThreadItem, { kind: 'sent' }>> = {}): ThreadItem =>
  ({ kind: 'sent', id, at: at(s), turn, to: 'nova', peer: 'nova', summary: `Résumé ${id}`, text: `Texte ${id}`, status: 'delivered', ...extra });
const received = (id: string, s: number, turn: number, extra: Partial<Extract<ThreadItem, { kind: 'received' }>> = {}): ThreadItem =>
  ({ kind: 'received', id, at: at(s), turn, from: 'nova', peer: 'nova', text: `Texte ${id}`, ...extra });

/** Otto's page in French, its thread `items`. */
async function openOtto(items: ThreadItem[], setup?: (d: MockDaemon) => void) {
  await Promise.all([loadWorkspace(), loadIde()]);
  seedAtelier();
  localStorage.setItem('desktop.lang', 'fr');
  localStorage.setItem('desktop.overview', JSON.stringify({ view: 'list', helpers: true, paused: false }));
  const d = await createMockDaemon(); daemons.push(d);
  d.machines([{ id: 'local', label: 'Local' }]);
  d.projects(PROJECTS);
  for (const s of listSessions()) d.upsert(s);
  d.thread('otto', items);
  setup?.(d);
  render(<App client={createDesktopFleet({ url: d.url, WebSocketImpl: WebSocket })} />);
  // Ready as `boot` is: the IDE's explorer lists the project's sessions.
  const side = within(await screen.findByRole('complementary', { name: 'Barre latérale' }));
  const user = userEvent.setup();
  await user.click(await within(await side.findByRole('tree')).findByRole('button', { name: /^Otto/ }, { timeout: 5000 }));
  await screen.findByRole('tabpanel', { name: 'Fil de la session' });
  return { d, user };
}

describe('messages between agents in the thread', () => {
  it('a received message is a card signed by its sender, not « Vous »', async () => {
    await openOtto([received('r1', 0, 1, { text: 'Le schéma de paiement est prêt.', sent: 's9' })]);
    const card = (await thread().findByText('Le schéma de paiement est prêt.')).closest<HTMLElement>('[data-message="r1"]')!;
    expect(card).not.toBeNull();
    expect(document.querySelector('.session-thread .prompt-block')).toBeNull();
    expect(card).toHaveTextContent('Message reçu');
    expect(card).toHaveTextContent(/^Message reçuDe Nova · voir son fil · suivre la conversation/);
    expect(within(card).getByText('Nova', { selector: 'strong' })).toBeVisible();
    // Its sender by name alone: no mascot in the thread (#41, the owner, 2026-11-27).
    expect(card.querySelector('.bot')).toBeNull();
    expect(thread().queryByText('Vous')).toBeNull();
    expect(within(card).getByRole('button', { name: 'voir son fil' })).toHaveAttribute('title', 'Voir dans le fil de Nova');
  });

  it('a sent message shows its summary and « lu », « Lu par Nova » in full', async () => {
    await openOtto([prompt('p1', 0, 1, 'Préviens Nova'), sent('s1', 5, 1, { summary: 'Le schéma est prêt', text: 'Tout est dans docs/schema.md.', status: 'read', received: 'r1' })]);
    const card = (await thread().findByText('Le schéma est prêt')).closest<HTMLElement>('[data-message="s1"]')!;
    expect(card).toHaveTextContent('Message envoyé');
    expect(card).toHaveTextContent(/^Message envoyéÀ Nova · ✓✓lu · voir son fil · suivre la conversation/);
    expect(card.querySelector('.message-read')).toHaveAttribute('title', 'Lu par Nova');
    expect(within(card).getByText('Tout est dans docs/schema.md.')).toBeVisible();
    // The sent card is in its exchange, after its prompt.
    expect(card.closest('.turn')!.querySelector('.prompt-block')).toHaveTextContent('Préviens Nova');
  });

  it('a sent message waiting, failed or delivered says so', async () => {
    await openOtto([prompt('p1', 0, 1, 'Préviens'),
      sent('s1', 1, 1, { status: 'sending', to: 'kit', peer: 'kit' }), sent('s2', 2, 1, { status: 'failed', to: 'bix', peer: 'bix' }), sent('s3', 3, 1, { status: 'delivered' })]);
    await thread().findByText('Résumé s3');
    expect(document.querySelector('[data-message="s1"]')).toHaveTextContent('Envoi…');
    expect(document.querySelector('[data-message="s2"]')).toHaveTextContent('Non remis');
    expect(document.querySelector('[data-message="s3"]')).toHaveTextContent('Remis, pas encore lu');
  });

  it('three messages with Nova: one header, folding makes three lines and back', async () => {
    const { user } = await openOtto([
      received('r1', 0, 1, { text: 'Tu as le schéma ?' }),
      sent('s1', 5, 1, { summary: 'Oui, le voici' }),
      prompt('p2', 10, 2, 'Continue'),
      received('r2', 15, 2, { text: 'Merci !\nJe regarde.' })
    ]);
    await unfoldPast(user, /Tu as le schéma/);
    await thread().findByText('Oui, le voici');
    const heads = document.querySelectorAll('.session-thread .message-head');
    expect(heads).toHaveLength(1);
    expect(heads[0]).toHaveTextContent('Échange avec Nova · 3 messages');
    expect(document.querySelectorAll('.session-thread .message-card')).toHaveLength(3);
    await user.click(thread().getByRole('button', { name: /Replier/ }));
    expect(document.querySelectorAll('.session-thread .message-card')).toHaveLength(0);
    const lines = [...document.querySelectorAll('.session-thread .message-line')];
    expect(lines.map(l => l.getAttribute('data-message'))).toEqual(['r1', 's1', 'r2']);
    expect(lines[1]).toHaveTextContent('Oui, le voici');
    expect(lines[2]).toHaveTextContent('Merci !');
    expect(lines[2]).not.toHaveTextContent('Je regarde.');
    // Still in its exchange.
    expect(lines[2]!.closest('.turn')).toHaveAttribute('aria-label', expect.stringMatching(/^Échange de /));
    expect(lines[2]!.closest('.turn')).not.toBe(lines[0]!.closest('.turn'));
    await user.click(thread().getByRole('button', { name: /Déplier/ }));
    expect(document.querySelectorAll('.session-thread .message-card')).toHaveLength(3);
    expect(document.querySelectorAll('.session-thread .message-line')).toHaveLength(0);
  });

  it('a long message is clamped until « Lire tout le message »', async () => {
    const { user } = await openOtto([received('r1', 0, 1, { text: 'Long. '.repeat(50) })]);
    const card = await screen.findByRole('article');
    const body = card.querySelector('.message-body')!;
    expect(body).toHaveClass('clamped');
    await user.click(within(card).getByRole('button', { name: 'Lire tout le message' }));
    expect(body).not.toHaveClass('clamped');
    await user.click(within(card).getByRole('button', { name: 'Réduire' }));
    expect(body).toHaveClass('clamped');
  });

  it('a short message is not clamped', async () => {
    await openOtto([received('r1', 0, 1, { text: 'Court.' })]);
    const card = await screen.findByRole('article');
    expect(card.querySelector('.message-body')).not.toHaveClass('clamped');
    expect(within(card).queryByRole('button', { name: 'Lire tout le message' })).toBeNull();
  });

  it('a session on another machine (#81): « Nova (PC) », the machine muted, the address as the tooltip; a reply « À VM-test (VM) »', async () => {
    await openOtto([
      received('r1', 0, 1, { from: 'PC:Nova', peer: undefined, text: 'Peux-tu relancer les migrations ?' }),
      sent('s1', 5, 1, { to: 'VM:VM-test', peer: undefined, text: 'La 0042 passe.' }),
      { kind: 'notice', id: 'n1', at: at(8), turn: 1, notice: 'other', task: 't-41', name: 'PC:Nova', text: '<ledge-task id="t-41" from="PC:Nova">Vérifier les migrations</ledge-task>' }
    ]);
    const card = (await thread().findByText('Peux-tu relancer les migrations ?')).closest<HTMLElement>('[data-message="r1"]')!;
    const who = within(card).getByTitle('Adresse : PC:Nova');
    expect(who).toHaveTextContent('Nova (PC)');
    expect(who.querySelector('.remote-machine')).toHaveTextContent('(PC)');
    expect(within(card).queryByRole('button', { name: 'voir son fil' })).toBeNull();
    const reply = document.querySelector<HTMLElement>('[data-message="s1"]')!;
    expect(within(reply).getByTitle('Adresse : VM:VM-test')).toHaveTextContent('VM-test (VM)');
    expect(document.querySelector('[data-notice="n1"] .notice-title')).toHaveTextContent('Tâche de Nova (PC)');
  });

  it('a sender on a machine this daemon declares, whose session Desktop knows, has « voir son fil »; another has none (scenario 2)', async () => {
    // The local daemon writes VM's sessions as VM:<name> (its label serves as the address); NAS is not followed; PC is this
    // machine's own name, which a local thread never uses for a sender.
    const { user } = await openOtto([
      received('r1', 0, 1, { from: 'VM:VM-test', peer: undefined, text: 'La 0042 passe.' }),
      received('r2', 5, 1, { from: 'NAS:Bob', peer: undefined, text: 'La sauvegarde est passée.' }),
      received('r3', 6, 1, { from: 'PC:Nova', peer: undefined, text: 'Moi-même ?' })
    ], d => {
      d.machines([{ id: 'local', label: 'Local' }, { id: 'vm', label: 'VM', ssh: 'vm-test' }]);
      d.extras.daemon = { version: '0.73.0', install: 'npm', systemd: true, peer: true };
      d.onMessage(m => { if (m.type === 'peer.status') d.reply({ type: 'peer.status.result', requestId: m.requestId, name: 'PC', hostname: 'GCH-LAPTOP',
        machines: [{ address: 'VM', label: 'VM', direction: 'out', state: 'linked', rows: [] }] }); });
    });
    // VM-test runs on the VM, as the fleet would have it from that machine's daemon.
    act(() => daemonStore.apply({ type: 'session.updated', session: fakeSession('vm:vmtest', { name: 'VM-test', cwd: '/w/vm' }) }));
    const vm = (await thread().findByText('La 0042 passe.')).closest<HTMLElement>('[data-message="r1"]')!;
    const bob = thread().getByText('La sauvegarde est passée.').closest<HTMLElement>('[data-message="r2"]')!;
    const self = thread().getByText('Moi-même ?').closest<HTMLElement>('[data-message="r3"]')!;
    const see = await within(vm).findByRole('button', { name: 'voir son fil' });
    // Found, VM-test still says its machine.
    expect(within(vm).getByTitle('Adresse : VM:VM-test')).toHaveTextContent('VM-test (VM)');
    expect(within(bob).queryByRole('button', { name: 'voir son fil' })).toBeNull();
    expect(within(self).queryByRole('button', { name: 'voir son fil' })).toBeNull();
    await user.click(see);
    await waitFor(() => expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'vm:vmtest'));
  });

  it('an exchange with a session on another machine is headed « Échange avec Nova (PC) »', async () => {
    await openOtto([
      received('r1', 0, 1, { from: 'PC:Nova', peer: undefined, text: 'Tu as le schéma ?' }),
      sent('s1', 5, 1, { to: 'PC:Nova', peer: undefined, summary: 'Oui, le voici' })
    ]);
    await thread().findByText('Oui, le voici');
    const heads = document.querySelectorAll('.session-thread .message-head');
    expect(heads).toHaveLength(1);
    expect(heads[0]).toHaveTextContent('Échange avec Nova (PC) · 2 messages');
    expect(heads[0]!.querySelector('.remote-who')).toHaveAttribute('title', 'Adresse : PC:Nova');
  });

  it('a message to another machine stops at « Remis »: « lu » does not cross machines (#81)', async () => {
    await openOtto([prompt('p1', 0, 1, 'Préviens'), sent('s1', 5, 1, { to: 'PC:Nova', peer: undefined, summary: 'Lancés', status: 'delivered' })]);
    const card = (await thread().findByText('Lancés')).closest<HTMLElement>('[data-message="s1"]')!;
    const status = card.querySelector('.message-read')!;
    expect(status).toHaveTextContent(/^✓Remis$/);
    expect(status).toHaveAttribute('title', 'Remis');
    expect(card).not.toHaveTextContent('pas encore lu');
  });

  it('a send another machine cannot take yet waits, said in orange with when it goes (#81); waiting on an answer is « Envoi… »', async () => {
    await openOtto([prompt('p1', 0, 1, 'Préviens'),
      sent('s1', 5, 1, { to: 'VM:VM-test', peer: undefined, summary: 'Corrige la 0043', status: 'sending', held: { machine: 'VM', why: 'down' } }),
      sent('s2', 6, 1, { to: 'VM:VM-test', peer: undefined, summary: 'Et relance', status: 'sending', held: { machine: 'VM', why: 'late' } })]);
    const held = (await thread().findByText('Corrige la 0043')).closest<HTMLElement>('[data-message="s1"]')!.querySelector('.message-read')!;
    expect(held).toHaveTextContent(/^…En attente : VM n’est pas joignable$/);
    expect(held).toHaveClass('is-held');
    expect(held).toHaveAttribute('title', 'Gardé par Ledge, envoyé dès que VM répond. Jeté au bout de 7 jours.');
    const late = document.querySelector('[data-message="s2"] .message-read')!;
    expect(late).toHaveTextContent(/^…Envoi…$/);
    expect(late).not.toHaveClass('is-held');
  });

  it('a send given up before it reached another machine: one warning notice per cause (#81)', async () => {
    const drop = (id: string, s: number, code: 'expired' | 'identity' | 'removed', days?: number): ThreadItem =>
      ({ kind: 'notice', id, at: at(s), turn: 1, notice: 'other', status: 'dropped', name: 'VM:VM-test', text: '<ledge-notice>…</ledge-notice>', reason: 'jeté', dropped: { code, address: 'VM:VM-test', machine: 'VM', ...(days ? { days } : {}) } });
    await openOtto([prompt('p1', 0, 1, 'Préviens'), drop('n1', 1, 'expired', 7), drop('n2', 2, 'identity'), drop('n3', 3, 'removed'), drop('n5', 5, 'expired', 30),
      { kind: 'notice', id: 'n4', at: at(4), turn: 1, notice: 'other', task: 't-38', name: 'Ledge', summary: 'abandonnée : expirée sur VM avant que son résultat te parvienne', text: '<ledge-task id="t-38" from="Ledge">…</ledge-task>',
        dropped: { code: 'task_expired', address: 'VM:VM-test', machine: 'VM' } }]);
    await waitFor(() => expect(document.querySelector('[data-notice="n4"]')).not.toBeNull());
    const line = (id: string) => document.querySelector<HTMLElement>(`[data-notice="${id}"]`)!;
    expect(line('n1').querySelector('.notice-title')).toHaveTextContent('Message à VM-test (VM) jeté : VM injoignable depuis 7 jours');
    // Towards a machine that declared this one, the daemon waited 30 days, and says so.
    expect(line('n5').querySelector('.notice-title')).toHaveTextContent('Message à VM-test (VM) jeté : VM injoignable depuis 30 jours');
    expect(line('n2').querySelector('.notice-title')).toHaveTextContent('Message à VM-test (VM) jeté : la nouvelle identité de VM a été acceptée sans l’envoyer');
    expect(line('n3').querySelector('.notice-title')).toHaveTextContent('Message à VM-test (VM) jeté : VM a été retirée de vos machines');
    expect(line('n4').querySelector('.notice-title')).toHaveTextContent('Tâche t-38 expirée sur VM avant que son résultat te parvienne');
    for (const id of ['n1', 'n2', 'n3', 'n4']) { expect(line(id)).toHaveClass('warn'); expect(line(id).querySelector('.notice-summary')).toBeNull(); }
    expect(line('n1').querySelector('.notice-kicker')).toHaveTextContent('Avis automatique');
    expect(line('n4').querySelector('.notice-kicker')).toHaveTextContent('TÂCHE');
    expect(within(line('n4')).getByRole('button', { name: 'Voir la tâche' })).toBeInTheDocument();
  });

  it('an expired send from an older daemon, which did not say how long it waited, keeps today’s notice and its reason (#81)', async () => {
    await openOtto([prompt('p1', 0, 1, 'Préviens'),
      { kind: 'notice', id: 'n1', at: at(1), turn: 1, notice: 'other', status: 'dropped', name: 'PC:Nova', text: '<ledge-notice>…</ledge-notice>',
        reason: 'PC n’a pas été joignable pendant 30 jours', dropped: { code: 'expired', address: 'PC:Nova', machine: 'PC' } }]);
    await waitFor(() => expect(document.querySelector('[data-notice="n1"]')).not.toBeNull());
    const line = document.querySelector<HTMLElement>('[data-notice="n1"]')!;
    expect(line).not.toHaveTextContent('depuis 7 jours');
    expect(line).not.toHaveClass('warn');
    expect(line.querySelector('.notice-title')).toHaveTextContent('Avis automatique entre sessions');
    expect(line.querySelector('.notice-summary')).toHaveTextContent(/^PC n’a pas été joignable pendant 30 jours$/);
  });

  it('a task copy given up with a message’s cause keeps today’s task notice: the mockup draws only the expired one (#81)', async () => {
    await openOtto([prompt('p1', 0, 1, 'Préviens'),
      { kind: 'notice', id: 'n1', at: at(1), turn: 1, notice: 'other', task: 't-39', name: 'Ledge', summary: 'abandonnée : VM injoignable depuis 7 jours', text: '<ledge-task id="t-39" from="Ledge">…</ledge-task>',
        dropped: { code: 'expired', address: 'VM:VM-test', machine: 'VM' } }]);
    await waitFor(() => expect(document.querySelector('[data-notice="n1"]')).not.toBeNull());
    const line = document.querySelector<HTMLElement>('[data-notice="n1"]')!;
    expect(line).not.toHaveClass('warn');
    expect(line.querySelector('.notice-title')).not.toHaveTextContent('Message à');
    expect(line.querySelector('.notice-summary')).toHaveTextContent('abandonnée : VM injoignable depuis 7 jours');
  });

  it('a local sender keeps its bare name, with no machine', async () => {
    await openOtto([received('r1', 0, 1, { text: 'Prêt.' })]);
    const card = (await thread().findByText('Prêt.')).closest<HTMLElement>('[data-message="r1"]')!;
    expect(card.querySelector('.remote-machine')).toBeNull();
  });

  it('a peer outside Ledge: its name, no « voir son fil »', async () => {
    await openOtto([received('r1', 0, 1, { from: 'zed', peer: undefined, text: 'Bonjour de loin.' })]);
    const card = (await thread().findByText('Bonjour de loin.')).closest<HTMLElement>('[data-message="r1"]')!;
    expect(within(card).getByText('zed', { selector: 'strong' })).toBeVisible();
    expect(within(card).queryByRole('button', { name: 'voir son fil' })).toBeNull();
    expect(within(card).getByRole('button', { name: 'suivre la conversation' })).toHaveAttribute('title', 'Suivre la conversation avec zed à côté du fil');
  });

  it('« voir son fil » opens Nova’s session', async () => {
    const { user } = await openOtto([received('r1', 0, 1, { text: 'Coucou.', sent: 's9' })]);
    await user.click(await thread().findByRole('button', { name: 'voir son fil' }));
    expect(await screen.findByRole('tabpanel', { name: 'Fil de la session' })).toBeVisible();
    expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'local:nova');
  });

  it('« voir son fil » opens Nova on the paired message, lit', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { d, user } = await openOtto([prompt('p1', 0, 1, 'Préviens Nova'), sent('s1', 1, 1, { received: 'recv-1-0' }), sent('s2', 2, 1, { received: 'recv-1-1' })]);
    d.thread('nova', [received('recv-1-0', 3, 1, { from: 'otto', peer: 'otto', sent: 's1' }), received('recv-1-1', 4, 1, { from: 'otto', peer: 'otto', sent: 's2' })]);
    await user.click((await thread().findAllByRole('button', { name: 'voir son fil' }))[0]!);
    await waitFor(() => expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'local:nova'));
    await waitFor(() => expect(document.querySelector('.message-card.lit[data-message="recv-1-0"]')).not.toBeNull());
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector('.message-card.lit')).toBeNull(), { timeout: 4000 });
  });

  it('« voir son fil » lights the paired message once Nova\u2019s thread arrives after the page mounted', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { d, user } = await openOtto([prompt('p1', 0, 1, 'Préviens Nova'), sent('s1', 1, 1, { received: 'recv-1-0' })]);
    d.thread('nova', []); // Nova's page mounts on an empty thread; the paired message is pushed afterwards
    await user.click(await thread().findByRole('button', { name: 'voir son fil' }));
    await waitFor(() => expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'local:nova'));
    expect(document.querySelector('.message-card.lit')).toBeNull();
    d.threadItem('nova', received('recv-1-0', 3, 1, { from: 'otto', peer: 'otto', sent: 's1' }));
    await waitFor(() => expect(document.querySelector('.message-card.lit[data-message="recv-1-0"]')).not.toBeNull());
  });

  it('a folded line is the first non-empty line, without its Markdown marker', async () => {
    const { user } = await openOtto([received('r1', 0, 1, { text: '\n# Titre du rapport\nSuite du texte.' }), received('r2', 1, 1, { text: '  > Citation\nAutre' }), received('r3', 2, 1, { text: '- Point\nAutre' })]);
    await user.click(await thread().findByRole('button', { name: /Replier/ }));
    const lines = [...document.querySelectorAll('.session-thread .message-line .message-line-text')].map(l => l.textContent);
    expect(lines).toEqual(['Titre du rapport', 'Citation', 'Point']);
  });

  it('« Nouveau » marks a received message or a sent one that arrived while away', async () => {
    const { d, user } = await openOtto([prompt('p1', 0, 1, 'Préviens Nova')]);
    await thread().findByText('Préviens Nova');
    // Away: Otto's tab closed (an IDE tab keeps its page while it is open, so a visit is a tab's life).
    await user.click(screen.getByRole('button', { name: 'Fermer Otto' }));
    d.threadItem('otto', sent('s1', 5, 1, { summary: 'Envoyé pendant ton absence' }));
    await user.click(within(screen.getByRole('tree')).getByRole('button', { name: /^Otto/ }));
    await screen.findByRole('tabpanel', { name: 'Fil de la session' });
    const marker = await thread().findByRole('separator', { name: 'Nouveau depuis votre dernière visite' });
    expect(marker.nextElementSibling!.querySelector('[data-message]')).toHaveAttribute('data-message', 's1');
    await user.click(screen.getByRole('button', { name: 'Fermer Otto' }));
    d.threadItem('otto', received('r1', 10, 2, { text: 'Reçu pendant ton absence' }));
    await user.click(within(screen.getByRole('tree')).getByRole('button', { name: /^Otto/ }));
    await screen.findByRole('tabpanel', { name: 'Fil de la session' });
    const next = await thread().findByRole('separator', { name: 'Nouveau depuis votre dernière visite' });
    // It opens its exchange as a prompt would: its first row.
    expect(next.parentElement!.firstElementChild).toBe(next);
    expect(next.nextElementSibling!.querySelector('[data-message]')).toHaveAttribute('data-message', 'r1');
  });

  it('a cross-session notice is a system event, never « Vous »: who finished, when, what its harness said, a way to that session', async () => {
    const { user } = await openOtto([
      { kind: 'notice', id: 'notice-1-0', at: at(0), turn: 1, notice: 'idle', name: 'nova', peer: 'nova', time: '09:17', summary: 'Le schéma est prêt…', text: '[Cross-session idle notice] "nova" …' },
      { kind: 'notice', id: 'notice-1-1', at: at(0), turn: 1, notice: 'delivery', status: 'held', count: 1, recipients: ['kit'], text: '[Cross-session delivery notice] …' },
      { kind: 'notice', id: 'notice-1-2', at: at(0), turn: 1, notice: 'delivery', status: 'refused', count: 2, recipients: [], text: '[Cross-session delivery notice] …' }
    ]);
    const idle = (await thread().findByText('Le schéma est prêt…')).closest<HTMLElement>('[data-notice="notice-1-0"]')!;
    expect(idle).toHaveTextContent('Nova a terminé · 09:17');
    expect(idle).toHaveAttribute('role', 'note');
    expect(document.querySelector('[data-notice="notice-1-1"]')).toHaveTextContent('Message à kit retenu : en attente d\u2019approbation');
    expect(document.querySelector('[data-notice="notice-1-1"]')).toHaveClass('warn');
    expect(document.querySelector('[data-notice="notice-1-2"]')).toHaveTextContent('2 messages à une autre session non remis : la session les refuse');
    expect(document.querySelector('.session-thread .prompt-block')).toBeNull();
    expect(thread().queryByText('Vous')).toBeNull();
    await user.click(within(idle).getByRole('button', { name: 'Ouvrir Nova' }));
    await waitFor(() => expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'local:nova'));
  });

  it('a task card, either side, says who handed it to whom and opens the task (#92)', async () => {
    const { user } = await openOtto([
      { kind: 'notice', id: 'task-t1-0', at: at(0), turn: 1, notice: 'other', task: 't1', taskOp: 'give', outgoing: true, name: 'nova', peer: 'nova', summary: 'Relire le reducer', text: 'Tâche « Relire le reducer » confiée à nova' },
      { kind: 'notice', id: 'notice-2-0', at: at(1), turn: 1, notice: 'other', task: 't2', name: 'Max', summary: 'Lance les tests', text: 'Tâche de Max : « Lance les tests »' }
    ]);
    const out = (await thread().findByText('Relire le reducer')).closest<HTMLElement>('[data-notice="task-t1-0"]')!;
    expect(out).toHaveTextContent('TÂCHE');
    expect(out).toHaveTextContent('Tâche confiée à Nova');
    const incoming = document.querySelector<HTMLElement>('[data-notice="notice-2-0"]')!;
    expect(incoming).toHaveTextContent('Tâche de Max');
    expect(within(incoming).getByRole('button', { name: 'Voir la tâche' })).toBeVisible();
    await user.click(within(out).getByRole('button', { name: 'Voir la tâche' }));
    // #40 D3: the Tasks view, on that task's detail.
    expect(await screen.findByRole('complementary', { name: 'Tâches' })).toBeVisible();
  });
});
