import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { fakeSession } from '@ledge/fleet/test/mockDaemon';
import type { Mockup, ThreadItem } from '@ledge/protocol';
import { boot, closeDaemons } from './helpers';

/** docs/mockups/ledge-ouvrir-maquettes.html, card 9 (option A) and card 4: in the IDE, « ▣ n » after « +N −N », the list tab beside, the
 *  preview in the same group, and a 404 that a new list does not fix says « Introuvable ». The mock daemon answers `mockups.list`;
 *  the fleet's generic routing of a local session's messages carries it. */

beforeEach(() => { localStorage.clear(); });
afterEach(async () => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); await closeDaemons(); });

const OTTO = fakeSession('otto', { name: 'Otto', cwd: '/w/ledge', state: 'working' });
const THREAD: ThreadItem[] = [{ kind: 'prompt', id: 'p1', at: new Date().toISOString(), turn: 1, text: 'Fais la maquette.' }];
const URL1 = 'http://127.0.0.1:47831/mockup/k1/ledge-export-historique.html';
const MINE: Mockup = { path: '/w/ledge/docs/mockups/ledge-export-historique.html', name: 'ledge-export-historique.html', kind: 'html', source: 'session', at: new Date().toISOString(), url: URL1 };
const PROJ: Mockup = { path: '/w/ledge/docs/mockups/ledge-split-down.html', name: 'ledge-split-down.html', kind: 'html', source: 'project', url: 'http://127.0.0.1:47831/mockup/k1/ledge-split-down.html' };

const chip = () => [...document.querySelectorAll<HTMLButtonElement>('.dchip')].find(b => b.textContent?.startsWith('▣'));
const lists = (d: Awaited<ReturnType<typeof boot>>['d']) => d.received.filter(m => m.type === 'mockups.list');

async function openOtto(mockups: boolean, items: Mockup[] = [MINE, PROJ], more = 3, all?: (m: { all?: true }) => { items: Mockup[]; more: number }) {
  const booted = await boot({ sessions: [OTTO], daemon: { version: '0.90.0', install: 'npm', systemd: true, ...(mockups ? { mockups: true } : {}) } });
  booted.d.thread('otto', THREAD);
  booted.d.onMessage(m => { if (m.type === 'mockups.list') booted.d.reply({ type: 'mockups.listing', requestId: m.requestId, id: m.id, ...(all ? all(m) : { items, more }) }); });
  await booted.user.click(booted.side.getByRole('button', { name: /^Otto/ }));
  await waitFor(() => expect(document.querySelector('.session-page')).toHaveAttribute('data-session', 'local:otto'));
  return booted;
}

describe('a session’s mockups in the IDE (card 9, A)', () => {
  it('« ▣ n » counts the list and « Voir toutes »’s rest; it opens the list beside, lit, and a row opens the preview in that group', async () => {
    const head = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', head);
    const { user } = await openOtto(true);
    await waitFor(() => expect(chip()).toBeDefined());
    expect(chip()).toHaveTextContent(/^▣5$/);
    expect(chip()).toHaveAttribute('title', 'Mockups: 5 · beside, in a linked group');
    expect(chip()).not.toHaveClass('on');
    await user.click(chip()!);
    const tab = await screen.findByRole('tab', { name: /▣ Mockups · Otto/ });
    await waitFor(() => expect(chip()).toHaveClass('on'));
    expect(chip()!.querySelector('.lk')).not.toBeNull();
    const list = within(document.querySelector<HTMLElement>('.mk-tab')!);
    expect(list.getByText('ledge-export-historique.html')).toBeVisible();
    expect(list.getByRole('button', { name: /^See all|Voir toutes/ })).toBeVisible();
    await user.click(list.getByText('ledge-export-historique.html'));
    const frame = await waitFor(() => { const f = document.querySelector<HTMLIFrameElement>('.mk-pv iframe'); expect(f).not.toBeNull(); return f!; });
    expect(frame).toHaveAttribute('src', URL1);
    expect(head).toHaveBeenCalledWith(URL1, expect.objectContaining({ method: 'HEAD' }));
    // The preview is in the list tab's group: both tabs share the tab strip.
    const strip = tab.closest('[role="tablist"]')!;
    expect(within(strip as HTMLElement).getByRole('tab', { name: /ledge-export-historique\.html/ })).toBeDefined();
  });

  it('a 404 the new list does not fix: one more list, then « Introuvable » with only « Copier le chemin »', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })));
    const { d, user } = await openOtto(true);
    await waitFor(() => expect(chip()).toBeDefined());
    await user.click(chip()!);
    const list = within(await waitFor(() => { const e = document.querySelector<HTMLElement>('.mk-tab'); expect(e).not.toBeNull(); return e!; }));
    const before = lists(d).length;
    await user.click(list.getByText('ledge-export-historique.html'));
    await screen.findByText('Not found', { selector: '.mk-pv h4' });
    expect(lists(d).length).toBeGreaterThan(before);
    expect(document.querySelector('.mk-pv iframe')).toBeNull();
  });

  it('an old project mockup opened from « Voir toutes » shows, and is not « Introuvable » (review-qa 1)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const OLD: Mockup = { path: '/w/ledge/docs/mockups/ledge-old.html', name: 'ledge-old.html', kind: 'html', source: 'project', url: 'http://127.0.0.1:47831/mockup/k1/ledge-old.html' };
    const { user } = await openOtto(true, [], 0, m => (m.all ? { items: [MINE, PROJ, OLD], more: 0 } : { items: [MINE, PROJ], more: 1 }));
    await waitFor(() => expect(chip()).toBeDefined());
    await user.click(chip()!);
    const list = within(await waitFor(() => { const e = document.querySelector<HTMLElement>('.mk-tab'); expect(e).not.toBeNull(); return e!; }));
    await user.click(list.getByRole('button', { name: /^See all/ }));
    await user.click(await list.findByText('ledge-old.html'));
    await waitFor(() => expect(document.querySelector('.mk-pv iframe')).toHaveAttribute('src', OLD.url));
    await new Promise(r => setTimeout(r, 300));
    expect(document.querySelector('.mk-pv iframe')).toHaveAttribute('src', OLD.url);
    expect(document.querySelector('.mk-pv h4')).toBeNull();
  });

  it('a key lost to a daemon restart: the list read again gives a new URL, which shows (review-qa 2)', async () => {
    const NEW = 'http://127.0.0.1:47831/mockup/k2/ledge-export-historique.html';
    vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(null, { status: u === URL1 ? 404 : 200 })));
    let asked = 0;
    const { user } = await openOtto(true, [], 0, () => (++asked <= 2 ? { items: [MINE, PROJ], more: 0 } : { items: [{ ...MINE, url: NEW }, PROJ], more: 0 }));
    await waitFor(() => expect(chip()).toBeDefined());
    await user.click(chip()!);
    const list = within(await waitFor(() => { const e = document.querySelector<HTMLElement>('.mk-tab'); expect(e).not.toBeNull(); return e!; }));
    await user.click(list.getByText('ledge-export-historique.html'));
    await waitFor(() => expect(document.querySelector('.mk-pv iframe')).toHaveAttribute('src', NEW));
    expect(document.querySelector('.mk-pv h4')).toBeNull();
    expect(document.querySelector('.mk-pv iframe')).toHaveAttribute('sandbox', expect.not.stringContaining('allow-top-navigation'));
  });

  it('no chip and no list asked when the daemon does not serve mockups, nor when the list is empty', async () => {
    const { d } = await openOtto(false);
    await new Promise(r => setTimeout(r, 300));
    expect(chip()).toBeUndefined();
    expect(lists(d)).toEqual([]);
    cleanup(); await closeDaemons(); localStorage.clear();
    const again = await openOtto(true, [], 0);
    await waitFor(() => expect(lists(again.d).length).toBeGreaterThan(0));
    await new Promise(r => setTimeout(r, 200));
    expect(chip()).toBeUndefined();
  });
});
