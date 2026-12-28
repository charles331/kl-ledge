import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PhoneHarnessUsage, PhoneServerMessage } from '@ledge/protocol';
import { copy } from '../../src/copy';
import { footLimit, indicators, modelName, overWindows, resetLabel, span, usageTone } from '../../src/model/usage';
import { Usage } from '../../src/screens/Usage';
import { HarnessLogo, windowLabel } from '../../src/ui/Limits';
import { session } from '../model/fixtures';
import { snapshot } from '../state/helpers';
import { setup } from './setup';

const NOW = Date.now();
const at = (min: number) => new Date(NOW + min * 60_000).toISOString();
const claude = (o: Partial<PhoneHarnessUsage> = {}): PhoneHarnessUsage => ({
  harness: 'claude', status: 'ok', readAt: at(-1),
  windows: [{ kind: 'five_hour', pct: 84, resetsAt: at(60) }, { kind: 'seven_day', pct: 58, resetsAt: at(4 * 24 * 60) }, { kind: 'model', model: 'Opus', pct: 100, resetsAt: at(4 * 24 * 60) }],
  ...o
});

/** Réglages › Usage, the point's « LIMITES » since #40 D9: the same Limits, the alert of the moment at its head. */
function point(usage: PhoneHarnessUsage[], alert = 0.8) {
  const t = setup();
  const snap = snapshot([session('a', { name: 'Bix', repo: 'ledge' })], 'Atelier', undefined, { confirm: true }) as Extract<PhoneServerMessage, { type: 'snapshot' }>;
  t.deliver({ ...snap, daemon: { ...snap.daemon, usage: true } } as PhoneServerMessage);
  t.deliver({ type: 'usage.state', harnesses: usage, prefs: { alert } });
  render(<Usage store={t.store} />);
  return screen.getByRole('main');
}

describe('the model', () => {
  it('names models, spans; the windows past the PC\'s threshold, in their order; tones', () => {
    expect([modelName('claude-opus-5-5'), modelName('gpt-6.1')]).toEqual(['Opus 5.5', 'gpt-6.1']);
    expect([span(40_000), span(72 * 60_000)]).toEqual(['40 s', '1 h 12']);
    const over = overWindows([claude(), claude({ status: 'expired', windows: [{ kind: 'five_hour', pct: 100, resetsAt: null }] })], 0.8);
    expect(over.map(r => [r.window.kind, r.tone])).toEqual([['five_hour', 'amber'], ['model', 'red']]);
    // The threshold not known yet: a reached window alone.
    expect(overWindows([claude()], null).map(r => r.tone)).toEqual(['red']);
    expect([usageTone(79, 0.8), usageTone(80, 0.8), usageTone(100, 0.8), usageTone(90, null)]).toEqual(['', 'amber', 'red', '']);
  });

  it('a session\'s indicators: model, effort (N1: read from the transcript too), context, duration; nothing unknown', () => {
    const s = session('a', { model: 'claude-opus-5-5', effort: 'high', context: { used: 92_000, window: 200_000, at: at(0) }, startedAt: at(-72) });
    expect(indicators(s, NOW, 0.85)).toEqual({ model: 'Opus 5.5', effort: 'élevé', context: { pct: 46, near: false }, duration: '1 h 12' });
    expect(Object.keys(indicators(session('b', { startedAt: at(-5) }), NOW, 0.85))).toEqual(['duration']);
  });
});

describe('Réglages › Usage (#40 D9)', () => {
  it('per harness its logo and windows, amber past the threshold, red reached; the reached one heads the screen', () => {
    const region = point([claude()]);
    const limits = within(region).getByRole('group', { name: copy.limits.limitsLabel });
    expect(limits.textContent).toContain('Claude Code');
    expect(limits.textContent).toContain('84 %');
    expect(limits.textContent).toContain('Opus');
    expect(limits.querySelector('svg.harness-claude')).not.toBeNull();
    // The reached window before the one past the threshold.
    expect(within(region).getByRole('status')).toHaveTextContent(/^Claude Code · Opus atteinte/);
    const pcts = [...limits.querySelectorAll('b')].map(b => [b.textContent, b.className.includes('text-attention') ? 'amber' : b.className.includes('text-approval') ? 'red' : '']);
    expect(pcts).toEqual([['84 %', 'amber'], ['58 %', ''], ['100 %', 'red']]);
  });

  it('a higher threshold: 84 % stays neutral', () => {
    const limits = within(point([claude()], 0.9)).getByRole('group', { name: copy.limits.limitsLabel });
    expect([...limits.querySelectorAll('b')].find(b => b.textContent === '84 %')?.className).not.toContain('text-attention');
  });

  it('says reading, expired, old and unreachable as the mockup does; nothing without limits', () => {
    expect(within(point([claude({ status: 'loading', readAt: null, windows: [] })])).getByText(copy.limits.loading)).toBeTruthy();
  });

  it.each([
    ['expired', 'Lecture impossible : reconnecte Claude Code sur le PC.'],
    ['stale', copy.limits.stale('12 min')],
    ['unreachable', copy.limits.unreach('25 min')]
  ] as const)('%s', (status, text) => {
    const readAt = status === 'unreachable' ? at(-25) : at(-12);
    const region = point([claude({ status, readAt, ...(status === 'expired' ? { windows: [] } : {}) })]);
    expect(within(region).getByText(text)).toBeTruthy();
  });

  it('without limits from the PC, no LIMITES', () => {
    expect(within(point([])).queryByRole('group', { name: copy.limits.limitsLabel })).toBeNull();
  });
});

describe('Cursor Agent in Réglages › Usage', () => {
  const reset = new Date(NOW + 24 * 86_400_000).toISOString();
  const cursor = (o: Partial<PhoneHarnessUsage> = {}): PhoneHarnessUsage => ({
    harness: 'cursor', status: 'ok', readAt: at(-1),
    windows: [{ kind: 'month', pct: 81, resetsAt: reset }, { kind: 'pool', pool: 'cursor', pct: 41, resetsAt: reset }, { kind: 'pool', pool: 'other', pct: 100, resetsAt: reset }],
    ...o
  });
  const date = resetLabel(reset, NOW);

  it('a reset a week or more away is a date', () => {
    expect(date).toMatch(/^\d{1,2} \S+\.?( \d{2}:\d{2})?$/);
    expect(resetLabel(reset, NOW, true)).toMatch(/^\d{1,2} [^\d:]+$/);
    const six = new Date(NOW + 6 * 86_400_000);
    const wd = six.toLocaleDateString('fr-FR', { weekday: 'short' });
    expect(resetLabel(six.toISOString(), NOW, true)).toBe(wd);
    expect(resetLabel(six.toISOString(), NOW)).toBe(`${wd} ${String(six.getHours()).padStart(2, '0')}:${String(six.getMinutes()).padStart(2, '0')}`);
  });

  it('Mois, Cursor, Autres with their % and « reprend »; the reached pool heads the screen', () => {
    const region = point([claude({ windows: [] }), cursor()]);
    const limits = within(region).getByRole('group', { name: copy.limits.limitsLabel });
    const c = limits.querySelector('[data-harness="cursor"]')!;
    expect(c.textContent).toContain('Cursor Agent');
    expect(c.querySelector('svg.harness-cursor')).not.toBeNull();
    expect(c.textContent).toContain('Mois');
    expect(c.textContent).toContain('81 %');
    expect(c.textContent).toContain('Cursor41 %');
    expect(c.textContent).toContain('Autres');
    expect(c.textContent).toContain(copy.limits.resumesOn(date));
    expect(c.textContent).toContain(`reprend le ${date}`);
    expect(within(region).getByRole('status')).toHaveTextContent(/^Cursor Agent · Autres atteinte/);
  });

  it('weekly plans say Semaine', () => {
    const week = within(point([cursor({ windows: [{ kind: 'seven_day', pct: 30, resetsAt: reset }] })])).getByRole('group', { name: copy.limits.limitsLabel });
    expect(week.textContent).toContain('Semaine');
  });

  it('unread says so', () => {
    expect(within(point([cursor({ windows: [] })])).getByText(copy.limits.unread)).toBeTruthy();
  });

  it('expired says Codex', () => {
    expect(within(point([claude({ harness: 'codex', status: 'expired', windows: [] })])).getByText('Lecture impossible : reconnecte Codex sur le PC.')).toBeTruthy();
  });

  it('expired says Cursor Agent', () => {
    expect(within(point([cursor({ status: 'expired', windows: [] })])).getByText('Lecture impossible : reconnecte Cursor Agent sur le PC.')).toBeTruthy();
  });
});

describe('Antigravity CLI in Réglages › Usage', () => {
  const weekReset = new Date(NOW + 8 * 86_400_000).toISOString();
  const agy = (o: Partial<PhoneHarnessUsage> = {}): PhoneHarnessUsage => ({
    harness: 'agy', status: 'ok', readAt: at(-2),
    windows: [
      { kind: 'five_hour', pct: 7, resetsAt: at(60) },
      { kind: 'seven_day', pct: 2, resetsAt: weekReset },
      { kind: 'pool', pool: 'third_party_5h', pct: 0, resetsAt: null },
      { kind: 'pool', pool: 'third_party_week', pct: 0, resetsAt: null }
    ],
    ...o
  });

  it('normal 2 groups: Gemini spark gradients, both group sub-headers, and 5 h / Semaine rows inside each group', () => {
    const region = point([agy()]);
    const limits = within(region).getByRole('group', { name: copy.limits.limitsLabel });
    const a = limits.querySelector('[data-harness="agy"]')!;
    expect(a.textContent).toContain('Antigravity CLI');
    const svg = a.querySelector('svg.harness-agy')!;
    expect(svg).not.toBeNull();
    const grads = [...svg.querySelectorAll('linearGradient')];
    expect(grads).toHaveLength(3);
    expect(svg.querySelectorAll('path')).toHaveLength(4);
    for (const g of grads) expect(svg.querySelector(`path[fill="url(#${g.id})"]`)).not.toBeNull();
    expect(a.textContent).toContain(copy.limits.grpGemini);
    expect(a.textContent).toContain(copy.limits.grpThird);
    expect(a.textContent).not.toContain(copy.limits.poolThird5);
    expect(a.textContent).not.toContain(copy.limits.poolThirdWeek);
    expect(within(a as HTMLElement).getAllByText(copy.limits.five)).toHaveLength(2);
    expect(within(a as HTMLElement).getAllByText(copy.limits.week)).toHaveLength(2);
    expect(within(region).queryByRole('status')).toBeNull();
  });

  it('multiple agy logos get distinct SVG gradient ids', () => {
    const { container } = render(<><HarnessLogo harness="agy" /><HarnessLogo harness="agy" /></>);
    const ids = [...container.querySelectorAll('linearGradient')].map(g => g.id);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });

  it('windowLabel names third-party pools for alerts and foot', () => {
    expect(windowLabel({ kind: 'pool', pool: 'third_party_5h', pct: 0, resetsAt: null })).toBe(copy.limits.poolThird5);
    expect(windowLabel({ kind: 'pool', pool: 'third_party_week', pct: 0, resetsAt: null })).toBe(copy.limits.poolThirdWeek);
  });

  it('Gemini-only (Free / Team): renders rows directly without group sub-headers', () => {
    const region = point([agy({ windows: [{ kind: 'seven_day', pct: 34, resetsAt: weekReset }] })]);
    const a = within(region).getByRole('group', { name: copy.limits.limitsLabel }).querySelector('[data-harness="agy"]')!;
    expect(a.textContent).toContain('Semaine');
    expect(a.textContent).toContain('34 %');
    expect(a.textContent).not.toContain(copy.limits.grpGemini);
    expect(a.textContent).not.toContain(copy.limits.grpThird);
  });

  it('PAYG (ok with no windows): shows the PAYG note and not Cursor\'s unread message', () => {
    const region = point([agy({ windows: [] })]);
    expect(within(region).getByText(copy.limits.agyNoQuota)).toBeTruthy();
    expect(within(region).queryByText(copy.limits.unread)).toBeNull();
  });

  it('over threshold on Gemini: amber gauge and alert banner', () => {
    const region = point([agy({
      windows: [
        { kind: 'five_hour', pct: 86, resetsAt: at(60) },
        { kind: 'seven_day', pct: 44, resetsAt: weekReset },
        { kind: 'pool', pool: 'third_party_5h', pct: 24, resetsAt: at(90) },
        { kind: 'pool', pool: 'third_party_week', pct: 11, resetsAt: weekReset }
      ]
    })]);
    expect(within(region).getByRole('status')).toHaveTextContent(/^Antigravity CLI · 5 h à 86 %/);
    const a = within(region).getByRole('group', { name: copy.limits.limitsLabel }).querySelector('[data-harness="agy"]')!;
    expect([...a.querySelectorAll('b')].find(b => b.textContent === '86 %')?.className).toContain('text-attention');
  });

  it('over threshold / reached on Claude & GPT pools: alert banner names Claude/GPT and prioritizes reached', () => {
    const reached3p = point([agy({
      windows: [
        { kind: 'five_hour', pct: 12, resetsAt: at(60) },
        { kind: 'seven_day', pct: 19, resetsAt: weekReset },
        { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: at(90) },
        { kind: 'pool', pool: 'third_party_week', pct: 85, resetsAt: weekReset }
      ]
    })]);
    expect(within(reached3p).getByRole('status')).toHaveTextContent(/^Antigravity CLI · Claude\/GPT 5 h atteinte/);
    const a = within(reached3p).getByRole('group', { name: copy.limits.limitsLabel }).querySelector('[data-harness="agy"]')!;
    expect([...a.querySelectorAll('b')].find(b => b.textContent === '100 %')?.className).toContain('text-approval');
    expect([...a.querySelectorAll('b')].find(b => b.textContent === '85 %')?.className).toContain('text-attention');
  });

  it('over threshold on third_party_week alone: alert banner names Claude/GPT sem.', () => {
    const region = point([agy({
      windows: [
        { kind: 'five_hour', pct: 10, resetsAt: at(60) },
        { kind: 'pool', pool: 'third_party_week', pct: 85, resetsAt: weekReset }
      ]
    })]);
    expect(within(region).getByRole('status')).toHaveTextContent(/^Antigravity CLI · Claude\/GPT sem\. à 85 %/);
  });

  it('expired says Antigravity CLI', () => {
    expect(within(point([agy({ status: 'expired', windows: [] })])).getByText('Lecture impossible : reconnecte Antigravity CLI sur le PC.')).toBeTruthy();
  });

  it('footLimit picks the first Gemini window for agy and null for PAYG', () => {
    const list = [agy()];
    expect(footLimit('agy', list, 0.8, NOW, true)).toMatchObject({ harness: 'agy', window: { kind: 'five_hour', pct: 7 }, tone: '' });
    expect(footLimit('agy', [agy({ windows: [] })], 0.8, NOW, true)).toBeNull();
  });
});
