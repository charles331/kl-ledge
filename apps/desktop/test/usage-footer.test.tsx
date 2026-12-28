import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { UsageAlert, UsageWindow } from '@ledge/protocol';
import { LangProvider } from '../src/i18n/lang';
import { HarnessLogo, UsageFooter } from '../src/usage/UsageFooter';
import type { UsageGroup } from '../src/usage/model';
import { fr as fr0 } from '../src/i18n/fr';
import { en as en0 } from '../src/i18n/en';
import { alertWindowName } from '../src/usage/alertName';

const openUrl = vi.hoisted(() => vi.fn());
vi.mock('../src/tauri/bridge', async orig => ({ ...(await orig<typeof import('../src/tauri/bridge')>()), openUrl }));

afterEach(() => { cleanup(); openUrl.mockClear(); });

const NOW = new Date(2026, 10, 7, 10, 0).getTime();
const DEC1 = new Date(2026, 11, 1, 13, 43).toISOString();
const min = (n: number) => new Date(NOW - n * 60_000).toISOString();
const month = (total: number, cursor: number, other: number): UsageWindow[] => [
  { kind: 'month', pct: total, resetsAt: DEC1 },
  { kind: 'pool', pool: 'cursor', pct: cursor, resetsAt: DEC1 },
  { kind: 'pool', pool: 'other', pct: other, resetsAt: DEC1 }
];
const cursor = (o: Partial<UsageGroup> = {}): UsageGroup => ({ key: 'cursor|x', harness: 'cursor', machines: ['local'], status: 'ok', readAt: min(1), windows: month(12, 8, 56), ...o });
const claude = (o: Partial<UsageGroup> = {}): UsageGroup => ({
  key: 'claude|x', harness: 'claude', machines: ['local'], status: 'ok', readAt: min(1),
  windows: [{ kind: 'five_hour', pct: 40, resetsAt: null }, { kind: 'seven_day', pct: 20, resetsAt: null }], ...o
});
const codex = (): UsageGroup => ({ key: 'codex|@local', harness: 'codex', machines: ['local'], status: 'ok', readAt: min(1), windows: [{ kind: 'five_hour', pct: 10, resetsAt: null }, { kind: 'seven_day', pct: 5, resetsAt: null }] });

const draw = (groups: UsageGroup[], lang: 'fr' | 'en' = 'fr') => render(
  <LangProvider lang={lang}><UsageFooter groups={groups} threshold={0.8} label={m => m} onSettings={() => {}} now={NOW} /></LangProvider>
);
const chip = (name = 'Limites de Cursor Agent : détail') => screen.getByRole('button', { name });

describe('Cursor Agent in the footer', () => {
  it('a monthly plan alone: Mois, the percent and the reset date; no pool under the threshold', () => {
    draw([cursor()]);
    expect(chip()).toHaveTextContent('Mois');
    expect(chip()).toHaveTextContent('12 %');
    expect(chip()).toHaveTextContent('↺ 1 déc.');
    expect(chip()).not.toHaveTextContent('Cursor');
    expect(chip()).not.toHaveTextContent('Autres');
  });

  it('a weekly plan: Semaine', () => {
    draw([cursor({ windows: [{ kind: 'seven_day', pct: 30, resetsAt: null }] })]);
    expect(chip()).toHaveTextContent('Semaine');
    expect(chip()).toHaveTextContent('30 %');
  });

  it('a pool reached shows in the chip; the detail names the total and each pool', () => {
    draw([cursor({ windows: month(81, 41, 100) })]);
    expect(chip()).toHaveTextContent('Autres');
    expect(chip()).toHaveTextContent('100 %');
    expect(chip()).not.toHaveTextContent('Cursor');
    fireEvent.click(chip());
    const pop = screen.getByRole('dialog');
    for (const t of ['Total inclus · mois', 'Par réserve', 'Modèles Cursor', 'Autres modèles', 'Composer, Grok, Auto', 'Claude, GPT, Gemini… au prix de l’API', 'atteinte · reprend le 1 déc.', 'remise le 1 déc. 13:43 · dans 24 j']) expect(pop).toHaveTextContent(t);
  });

  it('the weekly detail', () => {
    draw([cursor({ windows: [{ kind: 'seven_day', pct: 30, resetsAt: new Date(NOW + 5 * 86_400_000).toISOString() }] })]);
    fireEvent.click(chip());
    expect(screen.getByRole('dialog')).toHaveTextContent('Semaine · modèles Cursor');
  });

  it('English copy', () => {
    draw([cursor({ windows: month(81, 41, 100) })], 'en');
    expect(screen.getByRole('button', { name: 'Cursor Agent limits: detail' })).toHaveTextContent('Month');
    fireEvent.click(screen.getByRole('button', { name: 'Cursor Agent limits: detail' }));
    const pop = screen.getByRole('dialog');
    for (const t of ['Included total · month', 'By pool', 'Cursor models', 'Other models', 'reached · resumes on 1 Dec', 'resets on 1 Dec 13:43 · in 24 d']) expect(pop).toHaveTextContent(t);
  });

  it('next to Claude Code the Cursor chip has no reset', () => {
    draw([claude(), cursor()]);
    expect(chip()).toHaveTextContent('12 %');
    expect(chip()).not.toHaveTextContent('↺');
  });

  it('three groups: Claude keeps its 5 h reset, Codex and Cursor show none; each is a button for its detail', () => {
    const at = new Date(NOW + 3 * 3_600_000).toISOString();
    draw([claude({ windows: [{ kind: 'five_hour', pct: 40, resetsAt: at }, { kind: 'seven_day', pct: 20, resetsAt: at }] }), codex(), cursor()]);
    const chips = screen.getAllByRole('button');
    expect(chips).toHaveLength(3);
    expect(chips[0]).toHaveTextContent('↺');
    expect(chips[1]).not.toHaveTextContent('↺');
    expect(chips[2]).not.toHaveTextContent('↺');
  });

  it('limit not read: underlined message in the chip; the detail says why and links the dashboard', () => {
    draw([cursor({ windows: [] })]);
    expect(chip()).toHaveTextContent('limite non lue');
    fireEvent.click(chip());
    const pop = screen.getByRole('dialog');
    expect(pop).toHaveTextContent('Cursor ne donne pas à Ledge le détail de cette offre');
    fireEvent.click(within(pop).getByRole('button', { name: 'cursor.com/dashboard ↗' }));
    expect(openUrl).toHaveBeenCalledWith('https://cursor.com/dashboard?tab=usage');
  });

  it('#301: a refused account (expired) shows no group and no « session expirée »; the others stay; none left, nothing', () => {
    draw([claude({ status: 'expired', windows: [] }), cursor()]);
    expect(screen.queryByText(/session expirée|reconnectez-vous/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Limites de Claude Code : détail' })).toBeNull();
    expect(chip()).toHaveTextContent('12 %');
    cleanup();
    const { container } = draw([cursor({ status: 'expired', windows: [] })]);
    expect(container.querySelector('.usage-foot')).toBeNull();
  });

  it('#301: an old read keeps its values dimmed with « il y a … » within the hour; with nothing left to show, its group goes', () => {
    draw([claude({ status: 'stale', readAt: min(12) })]);
    const g = screen.getByRole('button', { name: 'Limites de Claude Code : détail' });
    expect(g).toHaveClass('dim');
    expect(g).toHaveTextContent('40 %');
    expect(g).toHaveTextContent('il y a 12 min');
    cleanup();
    const { container } = draw([claude({ status: 'stale', readAt: min(75), windows: [] })]);
    expect(container.querySelector('.usage-foot')).toBeNull();
  });

  it('unreachable names api2.cursor.sh in the detail', () => {
    draw([cursor({ status: 'unreachable' })]);
    fireEvent.click(chip());
    expect(screen.getByRole('dialog')).toHaveTextContent('api2.cursor.sh injoignable');
  });

  it('stale shows its age', () => {
    draw([cursor({ status: 'stale', readAt: min(22) })]);
    expect(chip()).toHaveTextContent('il y a 22 min');
  });
});

describe('the IDE\'s status bar', () => {
  // The IDE colours nothing amber (threshold Infinity) but its alerts still go at the setting: the detail names the setting.
  it('the detail names the alert setting, not the colours\' threshold', () => {
    render(<LangProvider lang="fr"><UsageFooter groups={[claude()]} threshold={Infinity} alertAt={0.8} label={m => m} onSettings={() => {}} now={NOW} /></LangProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Claude Code/ }));
    expect(screen.getByRole('dialog', { name: /Claude Code/ })).toHaveTextContent('Alerte à 80 %');
    expect(screen.getByRole('dialog', { name: /Claude Code/ })).not.toHaveTextContent('Infinity');
  });
});

describe('the providers\' logos', () => {
  it('Claude: its orange spark; Cursor and Codex: the text colour; agy: Gemini spark with unique gradient ids', () => {
    const c = render(<HarnessLogo harness="claude" />).container;
    expect(c.querySelector('path[fill="#D97757"]')).not.toBeNull();
    const k = render(<HarnessLogo harness="cursor" />).container;
    expect(k.querySelector('svg[fill="currentColor"]')).not.toBeNull();
    const o = render(<HarnessLogo harness="codex" />).container;
    expect(o.querySelector('svg[fill="currentColor"]')).not.toBeNull();
    const a = render(<><HarnessLogo harness="agy" /><HarnessLogo harness="agy" /></>).container;
    expect(a.querySelectorAll('path[fill="#3186FF"]')).toHaveLength(2);
    const ids = [...a.querySelectorAll('linearGradient')].map(el => el.id);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });
});

describe('Antigravity CLI (agy) in the footer', () => {
  const AT5 = new Date(NOW + 4 * 3_600_000).toISOString();
  const agy = (o: Partial<UsageGroup> = {}): UsageGroup => ({
    key: 'agy|@local', harness: 'agy', machines: ['local'], status: 'ok', readAt: min(2),
    windows: [
      { kind: 'five_hour', pct: 7, resetsAt: AT5 },
      { kind: 'seven_day', pct: 2, resetsAt: DEC1 },
      { kind: 'pool', pool: 'third_party_5h', pct: 0, resetsAt: null },
      { kind: 'pool', pool: 'third_party_week', pct: 0, resetsAt: null }
    ],
    ...o
  });
  const agyChip = (name = 'Limites de Antigravity CLI : détail') => screen.getByRole('button', { name });

  it('normal 2-group plan: 5 h & Semaine, no machine name on single machine; popover shows Gemini and Claude/GPT groups with untouched pools', () => {
    draw([agy()]);
    expect(agyChip()).toHaveTextContent('5 h');
    expect(agyChip()).toHaveTextContent('7 %');
    expect(agyChip()).toHaveTextContent('Semaine');
    expect(agyChip()).toHaveTextContent('2 %');
    expect(agyChip()).not.toHaveTextContent('local');
    expect(agyChip()).not.toHaveTextContent('Tiers');
    fireEvent.click(agyChip());
    const pop = screen.getByRole('dialog');
    for (const t of ['Limites · Antigravity CLI', 'Modèles Gemini', 'Neon, Carbon, Helium, Hydrogen, Orchestrator', 'Modèles Claude et GPT', 'Claude Opus 5.5, Sonnet 5.5', 'Session · 5 h', 'Semaine', 'non entamée', 'Alerte à 80 %']) expect(pop).toHaveTextContent(t);
    expect(pop.querySelector('.usep-row.first .ugr')).toHaveTextContent('Modèles Gemini');
    expect(pop.querySelector('.usep-row.first .uhint')).toHaveTextContent('Neon, Carbon, Helium, Hydrogen, Orchestrator');
  });

  it('shows machine names only when 2+ machines expose agy', () => {
    draw([agy({ key: 'agy|@local', machines: ['local'] }), agy({ key: 'agy|@vm', machines: ['vm'] })]);
    const chips = screen.getAllByRole('button', { name: 'Limites de Antigravity CLI : détail' });
    expect(chips).toHaveLength(2);
    expect(chips[0]).toHaveTextContent('local');
    expect(chips[1]).toHaveTextContent('vm');
  });

  it('surfaces hot third-party pools in FR and EN chips', () => {
    draw([agy({
      windows: [
        { kind: 'five_hour', pct: 12, resetsAt: AT5 },
        { kind: 'seven_day', pct: 19, resetsAt: DEC1 },
        { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: AT5 },
        { kind: 'pool', pool: 'third_party_week', pct: 85, resetsAt: DEC1 }
      ]
    })]);
    expect(agyChip()).toHaveTextContent('Tiers 5 h');
    expect(agyChip()).toHaveTextContent('100 %');
    expect(agyChip()).toHaveTextContent('Tiers sem.');
    expect(agyChip()).toHaveTextContent('85 %');
    cleanup();
    draw([agy({
      windows: [
        { kind: 'five_hour', pct: 12, resetsAt: AT5 },
        { kind: 'seven_day', pct: 19, resetsAt: DEC1 },
        { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: AT5 },
        { kind: 'pool', pool: 'third_party_week', pct: 85, resetsAt: DEC1 }
      ]
    })], 'en');
    const enChip = screen.getByRole('button', { name: 'Antigravity CLI limits: detail' });
    expect(enChip).toHaveTextContent('3P 5 h');
    expect(enChip).toHaveTextContent('3P wk');
  });

  it('Gemini-only plan (no third-party pools): shows Semaine · Gemini without empty third-party header', () => {
    draw([agy({ windows: [{ kind: 'seven_day', pct: 34, resetsAt: DEC1 }] })]);
    expect(agyChip()).toHaveTextContent('34 %');
    fireEvent.click(agyChip());
    const pop = screen.getByRole('dialog');
    expect(pop).toHaveTextContent('Semaine · Gemini');
    expect(pop.querySelector('.usep-row')).toBeNull();
    expect(pop).not.toHaveTextContent('Modèles Claude et GPT');
  });

  it('third-party-only plan (no Gemini windows): omits empty Modèles Gemini header and marks third-party header first', () => {
    draw([agy({
      windows: [
        { kind: 'pool', pool: 'third_party_5h', pct: 40, resetsAt: AT5 },
        { kind: 'pool', pool: 'third_party_week', pct: 10, resetsAt: DEC1 }
      ]
    })]);
    fireEvent.click(agyChip());
    const pop = screen.getByRole('dialog');
    expect(pop).not.toHaveTextContent('Modèles Gemini');
    const headers = pop.querySelectorAll('.usep-row');
    expect(headers).toHaveLength(1);
    expect(headers[0]).toHaveClass('first');
    expect(headers[0]).toHaveTextContent('Modèles Claude et GPT');
  });

  it('with threshold={Infinity} (IDE status bar): surfaces a 100 % third_party_5h pool in the chip, but not an 85 % one', () => {
    render(
      <LangProvider lang="fr">
        <UsageFooter
          groups={[agy({
            windows: [
              { kind: 'five_hour', pct: 12, resetsAt: AT5 },
              { kind: 'seven_day', pct: 19, resetsAt: DEC1 },
              { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: AT5 },
              { kind: 'pool', pool: 'third_party_week', pct: 85, resetsAt: DEC1 }
            ]
          })]}
          threshold={Infinity}
          alertAt={0.8}
          label={m => m}
          onSettings={() => {}}
          now={NOW}
        />
      </LangProvider>
    );
    expect(agyChip()).toHaveTextContent('Tiers 5 h');
    expect(agyChip()).toHaveTextContent('100 %');
    expect(agyChip()).not.toHaveTextContent('Tiers sem.');
    expect(agyChip()).not.toHaveTextContent('85 %');
  });

  it('PAYG (ok + empty windows): sans quota fixe / no fixed quota, hides Alert and Cursor dashboard link', () => {
    draw([agy({ windows: [] })]);
    expect(agyChip()).toHaveTextContent('sans quota fixe');
    fireEvent.click(agyChip());
    const pop = screen.getByRole('dialog');
    expect(pop).toHaveTextContent('Pay-As-You-Go');
    expect(pop).not.toHaveTextContent('Alerte à');
    expect(within(pop).queryByRole('button', { name: /cursor\.com/ })).toBeNull();
    cleanup();
    draw([agy({ windows: [] })], 'en');
    const enChip = screen.getByRole('button', { name: 'Antigravity CLI limits: detail' });
    expect(enChip).toHaveTextContent('no fixed quota');
    fireEvent.click(enChip);
    const enPop = screen.getByRole('dialog');
    expect(enPop).toHaveTextContent('Pay-As-You-Go');
    expect(enPop).not.toHaveTextContent('Alert at');
    expect(within(enPop).queryByRole('button', { name: /cursor\.com/ })).toBeNull();
  });

  it('unreachable names agy usage injoignable / agy usage unreachable', () => {
    draw([agy({ status: 'unreachable' })]);
    fireEvent.click(agyChip());
    expect(screen.getByRole('dialog')).toHaveTextContent('agy usage injoignable');
    cleanup();
    draw([agy({ status: 'unreachable' })], 'en');
    fireEvent.click(screen.getByRole('button', { name: 'Antigravity CLI limits: detail' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('agy usage unreachable');
  });

  it('expired agy group is hidden from the footer', () => {
    const { container } = draw([agy({ status: 'expired', windows: [] })]);
    expect(container.querySelector('.usage-foot')).toBeNull();
  });
});

describe('notification text', () => {
  it('a date reset reads « reprend le », an hour does not', async () => {
    const fr = fr0;
    expect(fr.usage.notifyBody('total du mois', '1 déc. 13:43', true)).toBe('total du mois · reprend le 1 déc. 13:43');
    expect(fr.usage.notifyBody('semaine', '14:30')).toBe('semaine · reprend 14:30');
  });
  it('an unknown pool is named as it came', () => {
    expect(alertWindowName(fr0.usage, 'cursor', { kind: 'pool', pool: 'zeta' as never, pct: 100, resetsAt: null })).toBe('zeta');
  });
  it('names agy Gemini and Claude/GPT windows cleanly in FR and EN', () => {
    expect(alertWindowName(fr0.usage, 'agy', { kind: 'five_hour', pct: 86, resetsAt: null })).toBe('Gemini · 5 h');
    expect(alertWindowName(fr0.usage, 'agy', { kind: 'seven_day', pct: 86, resetsAt: null })).toBe('Gemini · semaine');
    expect(alertWindowName(fr0.usage, 'agy', { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: null })).toBe('Claude et GPT · 5 h');
    expect(alertWindowName(fr0.usage, 'agy', { kind: 'pool', pool: 'third_party_week', pct: 90, resetsAt: null })).toBe('Claude et GPT · semaine');
    expect(alertWindowName(en0.usage, 'agy', { kind: 'five_hour', pct: 86, resetsAt: null })).toBe('Gemini · 5 h');
    expect(alertWindowName(en0.usage, 'agy', { kind: 'seven_day', pct: 86, resetsAt: null })).toBe('Gemini · week');
    expect(alertWindowName(en0.usage, 'agy', { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: null })).toBe('Claude & GPT · 5 h');
    expect(alertWindowName(en0.usage, 'agy', { kind: 'pool', pool: 'third_party_week', pct: 90, resetsAt: null })).toBe('Claude & GPT · week');
  });
});
