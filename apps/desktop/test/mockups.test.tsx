import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Mockup } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { MESSAGES } from '../src/i18n/messages';
import { MockupsContext, useMockupActions } from '../src/mockups/actions';
import { metaParts, mockupRef, parseMockupRef, remoteOrigin, showable, stepIn, whenText } from '../src/mockups/model';
import { MockupRow } from '../src/mockups/MockupRow';

afterEach(cleanup);

/** docs/mockups/ledge-ouvrir-maquettes.html (A everywhere): the row of a mockup, card 2, its states, card 6, its texts, card 7. */
const fr = MESSAGES.fr.mockups, en = MESSAGES.en.mockups;
const NOW = new Date(2026, 11, 23, 19, 40).getTime();
const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();
const HTML: Mockup = { path: '/w/ledge/docs/mockups/ledge-export-historique.html', name: 'ledge-export-historique.html', kind: 'html', source: 'session', at: new Date(NOW - 12 * 60_000).toISOString(), url: 'http://127.0.0.1:47831/mockup/k/ledge-export-historique.html',
  shots: [{ path: '/w/ledge/docs/mockups/ledge-export-historique.png', name: 'ledge-export-historique.png', url: 'http://127.0.0.1:47831/mockup/k/ledge-export-historique.png' }] };
const DC: Mockup = { path: '/w/hold/docs/mockups/lot-5/Resultats.dc.html', name: 'Resultats.dc.html', kind: 'canvas', source: 'project', at: at(22, 17, 40), dir: '/w/hold/docs/mockups/lot-5' };
const GONE: Mockup = { path: '/w/ledge/docs/mockups/ledge-suivi-demandes.html', name: 'ledge-suivi-demandes.html', kind: 'html', source: 'evidence', seat: 'design-ux', missing: true };

describe('the row’s date (card 2)', () => {
  it('says minutes within the hour, then today, yesterday or the day, with the time', () => {
    expect(whenText(new Date(NOW - 20_000).toISOString(), fr.when, 'fr', NOW)).toBe('à l’instant');
    expect(whenText(new Date(NOW - 12 * 60_000).toISOString(), fr.when, 'fr', NOW)).toBe('il y a 12 min');
    expect(whenText(at(23, 9, 28), fr.when, 'fr', NOW)).toBe('aujourd’hui, 09:28');
    expect(whenText(at(22, 17, 40), fr.when, 'fr', NOW)).toBe('hier, 17:40');
    expect(whenText(at(20, 8, 5), fr.when, 'fr', NOW)).toMatch(/^20 déc\.?, 08:05$/);
    expect(whenText(at(22, 17, 40), en.when, 'en', NOW)).toBe('yesterday, 17:40');
  });
  it('says nothing for a date the daemon did not give or could not read', () => {
    expect(whenText(undefined, fr.when, 'fr', NOW)).toBeNull();
    expect(whenText('soon', fr.when, 'fr', NOW)).toBeNull();
  });
});

describe('the row’s second line', () => {
  it('gives the date, where it comes from and its screenshots; a canvas « ne s’ouvre pas seule »; a missing file only « Introuvable »', () => {
    const text = (m: Mockup) => metaParts(m, fr, 'fr', NOW).map(p => p.text).join(' · ');
    expect(text(HTML)).toBe('il y a 12 min · écrite dans cette session · 1 capture');
    expect(text(DC)).toBe('hier, 17:40 · du projet · ne s’ouvre pas seule');
    expect(metaParts(DC, fr, 'fr', NOW).at(-1)?.tone).toBe('warn');
    expect(text({ ...HTML, source: 'evidence', seat: 'design-ux', shots: undefined, at: undefined })).toBe('preuve de design-ux');
    // A seat as the board names it (design-ux 19:56Z): its short name, its rig greyed, the full address in the tooltip.
    const ev = metaParts({ ...HTML, source: 'evidence', seat: 'dev@ledge-dev', shots: undefined, at: undefined }, fr, 'fr', NOW)[0];
    expect(ev).toEqual({ text: 'preuve de dev', dim: 'ledge-dev', title: 'dev@ledge-dev' });
    expect(metaParts({ ...HTML, source: 'evidence', seat: 'dev@ledge-dev', shots: undefined, at: undefined }, en, 'en', NOW)[0]?.text).toBe('evidence from dev');
    expect(text(GONE)).toBe('Introuvable · déplacée ou supprimée');
    expect(metaParts(GONE, fr, 'fr', NOW)[0]?.tone).toBe('bad');
  });
});

describe('the preview tab’s ref', () => {
  it('reads back its origin and path, and nothing else', () => {
    expect(parseMockupRef(mockupRef({ kind: 'session', id: 'local:s1' }, HTML.path))).toEqual({ origin: { kind: 'session', id: 'local:s1' }, path: HTML.path });
    expect(parseMockupRef(mockupRef({ kind: 'card', machine: 'local', card: 'm1' }, DC.path))).toEqual({ origin: { kind: 'card', machine: 'local', card: 'm1' }, path: DC.path });
    for (const bad of ['', 'x', '{}', '{"p":""}', '{"p":"/a"}', '{"m":"local","p":"/a"}']) expect(parseMockupRef(bad)).toBeNull();
  });
  it('shows only a served html or png, and ‹ › goes round the list', () => {
    expect([HTML, DC, GONE, { ...HTML, url: undefined }].map(showable)).toEqual([true, false, false, false]);
    expect(stepIn([HTML, DC, GONE], HTML.path, 1)).toBe(DC);
    expect(stepIn([HTML, DC, GONE], HTML.path, -1)).toBe(GONE);
    expect(stepIn([HTML], HTML.path, 1)).toBeNull();
    // From a path no longer listed: › to the first, ‹ to the last (review-qa 6).
    expect(stepIn([HTML, DC, GONE], '/elsewhere.html', 1)).toBe(HTML);
    expect(stepIn([HTML, DC, GONE], '/elsewhere.html', -1)).toBe(GONE);
  });
});

describe('« Copier le chemin »', () => {
  const Copy = ({ remote }: { remote?: boolean }) => { const act = useMockupActions(remote); return <button type="button" onClick={() => act.copy(HTML)}>go</button>; };
  it('copies the absolute path as Windows opens it, and the Linux one for another machine’s file', async () => {
    const share = (p: string) => `\\\\wsl.localhost\\Ubuntu${p.replaceAll('/', '\\')}`;
    const writeText = vi.fn(async () => {}), notify = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    (window as unknown as { __ledgeWindowsPath?: unknown }).__ledgeWindowsPath = share;
    try {
      const ui = (remote: boolean) => <LangProvider lang="fr"><MockupsContext.Provider value={{ notify, store: null }}><Copy remote={remote} /></MockupsContext.Provider></LangProvider>;
      const { rerender } = render(ui(false));
      fireEvent.click(screen.getByRole('button', { name: 'go' }));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('\\\\wsl.localhost\\Ubuntu\\w\\ledge\\docs\\mockups\\ledge-export-historique.html'));
      await waitFor(() => expect(notify).toHaveBeenLastCalledWith(`Chemin copié : ${share(HTML.path)}`));
      rerender(ui(true));
      fireEvent.click(screen.getByRole('button', { name: 'go' }));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(HTML.path));
    } finally { delete (window as unknown as { __ledgeWindowsPath?: unknown }).__ledgeWindowsPath; vi.unstubAllGlobals(); }
  });
  it('knows another machine’s session or card from this PC’s', () => {
    expect([{ kind: 'session', id: 'local:s1' }, { kind: 'session', id: 's1' }, { kind: 'card', machine: 'local', card: 'c' }].map(o => remoteOrigin(o as never))).toEqual([false, false, false]);
    expect([{ kind: 'session', id: 'nas:s1' }, { kind: 'card', machine: 'nas', card: 'c' }].map(o => remoteOrigin(o as never))).toEqual([true, true]);
  });
});

describe('MockupRow', () => {
  const row = (m: Mockup, p: Partial<Parameters<typeof MockupRow>[0]> = {}) => {
    const onOpen = vi.fn(), onBrowser = vi.fn(), onCopy = vi.fn();
    render(<LangProvider lang="fr"><MockupRow mockup={m} onOpen={onOpen} onBrowser={onBrowser} onCopy={onCopy} {...p} /></LangProvider>);
    return { onOpen, onBrowser, onCopy, el: screen.getByTitle(m.path) };
  };
  it('opens on a click, and offers « Navigateur » and « Copier le chemin » without opening', () => {
    const { onOpen, onBrowser, onCopy, el } = row(HTML);
    expect(el.textContent).toContain('HTML');
    expect(el.textContent).toContain('ledge-export-historique.html');
    fireEvent.click(screen.getByRole('button', { name: 'Navigateur' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copier le chemin' }));
    expect(onBrowser).toHaveBeenCalledOnce();
    expect(onCopy).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(el);
    fireEvent.keyDown(el, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
  it('on a mission card, offers « Ouvrir dans Ledge » in place of the browser, but not on a missing file nor another machine’s', () => {
    const { onOpen } = row(HTML, { onBrowser: undefined, openInLedge: true });
    expect(screen.queryByRole('button', { name: 'Navigateur' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir dans Ledge' }));
    expect(onOpen).toHaveBeenCalledOnce();
    cleanup();
    row(GONE, { onBrowser: undefined, openInLedge: true });
    expect(screen.queryByRole('button', { name: 'Ouvrir dans Ledge' })).toBeNull();
    cleanup();
    row({ ...HTML, url: undefined }, { onBrowser: undefined, openInLedge: true, machine: 'NAS' });
    expect(screen.queryByRole('button', { name: 'Ouvrir dans Ledge' })).toBeNull();
  });
  it('gives a canvas no « Navigateur », and marks it « TOILE »', () => {
    const { el } = row(DC);
    expect(el.textContent).toContain('TOILE');
    expect(screen.queryByRole('button', { name: 'Navigateur' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copier le chemin' })).toBeTruthy();
  });
  it('strikes a missing file through: it opens nothing, and keeps only « Copier le chemin », always shown', () => {
    const { onOpen, el } = row(GONE);
    expect(el.className).toContain('gone');
    expect(el.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(el);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Navigateur' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copier le chemin' }).parentElement?.className).toContain('always');
  });
  it('names an evidence’s seat as the board does: « preuve de dev », « ledge-dev » greyed, the full address in its tooltip', () => {
    const { el } = row({ ...HTML, source: 'evidence', seat: 'dev@ledge-dev', at: undefined, shots: undefined });
    expect(el.querySelector('.mk-mt')).toHaveTextContent(/^preuve de dev ledge-dev$/);
    expect(el.querySelector('.mk-dim')).toHaveTextContent('ledge-dev');
    expect(screen.getByTitle('dev@ledge-dev')).toHaveTextContent('preuve de dev ledge-dev');
  });
  it('another machine’s page (no URL): « · sur NAS » greyed with its reason, no button role, a click opens nothing, « Copier le chemin » always', () => {
    const far: Mockup = { ...HTML, url: undefined, shots: undefined, at: undefined, source: 'project' };
    const { onOpen, el } = row(far, { machine: 'NAS' });
    expect(el).toHaveClass('away');
    expect(el).not.toHaveAttribute('role');
    expect(el.querySelector('.mk-mt')).toHaveTextContent(/^du projet · sur NAS$/);
    expect(screen.getByTitle('Elle est sur NAS : Ledge ne peut pas l’afficher ici.')).toHaveTextContent('sur NAS');
    fireEvent.click(el);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Navigateur' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copier le chemin' }).parentElement?.className).toContain('always');
  });
  it('shows no gesture it was not given (a mission card may pass neither)', () => {
    render(<LangProvider lang="en"><MockupRow mockup={HTML} onOpen={() => {}} /></LangProvider>);
    expect(screen.queryByRole('button', { name: 'Browser' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy path' })).toBeNull();
  });
});
