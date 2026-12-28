import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HarnessUsage, UsageStateMessage } from '@ledge/protocol';
import { until } from './helpers.js';
import { mockupSessions, startTui } from './tui-fixture.js';

// The harnesses' limits in the TUI (docs/mockups/ledge-harness-usage.html, « TUI »). LEDGE_TUI_SHOTS=<dir> also writes the
// frames, to compare with the mockup's TUI captures.
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const monday = () => { const d = new Date(); d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7)); d.setHours(9, 0, 0, 0); return d.toISOString(); };
const claude = (o: Partial<HarnessUsage> = {}): HarnessUsage => ({
  harness: 'claude', account: 'a1b2c3d4e5f6', status: 'ok', readAt: at(-1),
  windows: [{ kind: 'five_hour', pct: 84, resetsAt: at(65) }, { kind: 'seven_day', pct: 58, resetsAt: monday() }, { kind: 'model', model: 'Opus', pct: 100, resetsAt: monday() }, { kind: 'model', model: 'Fable', pct: 20, resetsAt: monday() }],
  ...o
});
const state = (harnesses: HarnessUsage[], alerts: UsageStateMessage['alerts'] = []): UsageStateMessage => ({ type: 'usage.state', harnesses, alerts, prefs: { alert: 0.8 } });
const alerts = (): UsageStateMessage['alerts'] => [
  { id: 'a5', harness: 'claude', account: 'a1b2c3d4e5f6', window: { kind: 'five_hour', pct: 84, resetsAt: at(65) }, level: 'threshold', at: at(0) },
  { id: 'aopus', harness: 'claude', account: 'a1b2c3d4e5f6', window: { kind: 'model', model: 'Opus', pct: 100, resetsAt: monday() }, level: 'full', at: at(-12) }
];
const shot = (name: string, frame: string) => { if (process.env.LEDGE_TUI_SHOTS) writeFileSync(`${process.env.LEDGE_TUI_SHOTS}/${name}.txt`, frame); };
// Otto as Ledge launched it: Opus 5.5, high, 46 % of its context, open 1 h 12 ago; Nova past « Contexte max ».
const sessions = () => mockupSessions().map(s => (s.id === 'otto' ? { ...s, model: 'claude-opus-5-5', effort: 'high', context: { used: 92_000, window: 200_000, at: at(0) }, startedAt: at(-72) }
  : s.name === 'Nova' ? { ...s, context: { used: 176_000, window: 200_000, at: at(0) } } : s));

describe('ledge tui: usage limits', () => {
  // Midday, whatever the hour the suite runs: a reset 65 minutes away stays today, so it reads `HH:MM` (review of 889e72f3).
  // Only the date is fixed; the timers stay real, for the daemon, the fleet and the frames.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 10, 5, 12, 0)); });
  afterEach(() => { vi.useRealTimers(); });

  it('a foot line above the keys on every screen, its alert in place of the harness (#40, D9), the card and the thread say model · effort · ctx · duration', async () => {
    const tui = await startTui({ sessions: sessions() });
    try {
      await tui.resize(120, 34);
      tui.daemon.push(state([claude()]));
      await until(() => tui.frame().includes('✻'));
      const f = tui.frame();
      shot('tui-overview-120', f);
      expect(f).toMatch(/✻ 5 h █+░* 84% ↺\d\d:\d\d +Semaine █+░* 58% ↺\S+ +Opus █+ 100%/);
      expect(f).toMatch(/Claude Code · Opus 5\.5 élevé · ctx 46 % · 1 h 1\d/);
      // The alerts left « À toi » for the foot line: the worst (a limit reached) in place of the harness's windows, then « +1 ».
      tui.daemon.push(state([claude()], alerts()));
      await until(() => tui.frame().includes('Claude Code · Opus semaine atteinte'));
      const a = tui.frame();
      shot('tui-overview-alert-120', a);
      expect(a).toMatch(/Claude Code · Opus semaine atteinte · reprend .* \+1/);
      expect(a).not.toContain('5 h à 84 %');
      expect(a).not.toMatch(/✻ 5 h █/);
      tui.daemon.push(state([claude()]));
      await until(() => /✻ 5 h █/.test(tui.frame()));
      expect(f).toMatch(/Nova .*◔88%/);
      // 80 columns: no gauges, « sem » without its reset.
      await tui.resize(80, 34);
      const n = tui.frame();
      shot('tui-overview-80', n);
      expect(n).toMatch(/✻ 5 h 84% ↺\d\d:\d\d +sem 58% +Opus 100%/);
      // The session's thread: its title carries them, the topic first to go at 80 columns.
      await tui.resize(120, 34);
      await tui.press('\r');
      await until(() => tui.frame().includes('ÉCRIRE'));
      shot('tui-session-120', tui.frame());
      expect(tui.frame()).toMatch(/OTTO · CÂBLER LA LISTE DES SESSIONS · CLAUDE CODE · OPUS 5\.5 ÉLEVÉ · CTX 46 % · 1 H 1\d/);
      expect(tui.frame()).toContain('✻ 5 h');
      await tui.resize(80, 34);
      shot('tui-session-80', tui.frame());
      expect(tui.frame()).toMatch(/OTTO · CLAUDE CODE · OPUS 5\.5 ÉLEVÉ · CTX 46 % · 1 H 1\d/);
    } finally { await tui.cleanup(); }
  });

  it('old, unreachable, expired and loading say so; nothing at all without limits', async () => {
    const tui = await startTui();
    try {
      await tui.resize(120, 34);
      expect(tui.frame()).not.toContain('✻');
      tui.daemon.push(state([claude({ status: 'stale', readAt: at(-12) })]));
      await until(() => /il y a 1[12] min/.test(tui.frame()));
      tui.daemon.push(state([claude({ status: 'unreachable', readAt: at(-25) })]));
      await until(() => tui.frame().includes('injoignable'));
      tui.daemon.push(state([claude({ status: 'expired', windows: [] })]));
      await until(() => tui.frame().includes('session expirée : reconnectez-vous dans Claude Code'));
      tui.daemon.push(state([claude({ status: 'loading', readAt: null, windows: [] })]));
      await until(() => tui.frame().includes('✻ lecture…'));
      // Codex: one group per machine, named (N2).
      tui.daemon.push(state([claude(), { harness: 'codex', account: null, status: 'ok', readAt: at(-2), windows: [{ kind: 'five_hour', pct: 18, resetsAt: at(170) }, { kind: 'seven_day', pct: 41, resetsAt: monday() }] }]));
      await until(() => tui.frame().includes('>_ Local'));
    } finally { await tui.cleanup(); }
  });

  it('Settings: « Alerte de limite » sent to every machine, and every window in full (M10)', async () => {
    const tui = await startTui();
    try {
      await tui.resize(80, 34);
      await tui.press('4');
      await until(() => tui.frame().includes('Contexte max'));
      expect(tui.frame()).toContain('aucune machine ne donne ses limites');
      tui.daemon.push(state([claude()]));
      await until(() => tui.frame().includes('LIMITES'));
      const f = tui.frame();
      shot('tui-settings-80', f);
      expect(f).toMatch(/Alerte de limite +◂ 80 % ▸ +au-delà : la ligne d’usage du pied prévient/);
      expect(f).toMatch(/Claude Code · Local +lu il y a \d+ (s|min)/);
      expect(f).toMatch(/Fable +██░+ +20 %/);
      await tui.press('j'); await tui.press('j'); await tui.press('j');
      await tui.press('\x1b[C');
      await until(() => tui.daemon.received.some(m => m.type === 'usage.set'));
      expect(tui.daemon.received.find(m => m.type === 'usage.set')).toEqual({ type: 'usage.set', prefs: { alert: 0.85 } });
    } finally { await tui.cleanup(); }
  });

  it('two machines: a Codex alert (no account) takes the place of the machine it is about, never the PC’s (review of #40 PR 2c)', async () => {
    const { usageSegments } = await import('../src/tui/ui/UsageLine.js');
    const { glyphsFor } = await import('../src/tui/glyphs.js');
    const { fr } = await import('../src/tui/i18n/fr.js');
    const { usageGroups } = await import('@ledge/fleet');
    const reset = at(120);
    const codex = (pct: number, resetsAt: string): HarnessUsage => ({ harness: 'codex', account: null, status: 'ok', readAt: at(-1), windows: [{ kind: 'five_hour', pct, resetsAt }, { kind: 'seven_day', pct: 40, resetsAt: monday() }] });
    const alert = { id: 'cx5', harness: 'codex' as const, account: null, window: { kind: 'five_hour' as const, pct: 100, resetsAt: reset }, level: 'full' as const, at: at(0) };
    const states = new Map([['local', state([codex(22, at(200))])], ['srv', state([codex(100, reset)], [alert])]]);
    const groups = usageGroups(states, () => true, Date.now());
    const line = usageSegments(groups, { wide: true, threshold: 0.8, now: Date.now(), lang: 'fr', label: id => (id === 'srv' ? 'Serveur' : 'Local'), t: fr as never, g: glyphsFor({}), alerts: [alert] }).map(x => x[0]).join('');
    // The PC's Codex keeps its windows; the server's gives way to the alert.
    expect(line).toMatch(/>_ Local 5 h \S+ 22%/);
    expect(line).toContain('Codex · 5 h atteinte');
    expect(line).not.toMatch(/>_ Serveur/);
    // The same reset to the millisecond on both: the alert still goes to the machine whose window reached it.
    const same = usageGroups(new Map([['local', state([codex(22, reset)])], ['srv', state([codex(100, reset)], [alert])]]), () => true, Date.now());
    const tied = usageSegments(same, { wide: true, threshold: 0.8, now: Date.now(), lang: 'fr', label: id => (id === 'srv' ? 'Serveur' : 'Local'), t: fr as never, g: glyphsFor({}), alerts: [alert] }).map(x => x[0]).join('');
    expect(tied).toMatch(/>_ Local 5 h \S+ 22%/);
    expect(tied).not.toMatch(/>_ Serveur/);
    // An alert none of whose windows matches leads the line, every machine keeping its own.
    const odd = { ...alert, window: { kind: 'seven_day' as const, pct: 99, resetsAt: at(9000) } };
    const lone = usageSegments(groups, { wide: true, threshold: 0.8, now: Date.now(), lang: 'fr', label: id => (id === 'srv' ? 'Serveur' : 'Local'), t: fr as never, g: glyphsFor({}), alerts: [odd] }).map(x => x[0]).join('');
    expect(lone.startsWith('Codex · semaine')).toBe(true);
    expect(lone).toMatch(/>_ Local 5 h/);
    expect(lone).toMatch(/>_ Serveur 5 h/);
  });

  describe('Cursor Agent', () => {
    const DEC1 = () => new Date(2026, 11, 1, 13, 43).toISOString();
    const cursor = (o: Partial<HarnessUsage> = {}): HarnessUsage => ({
      harness: 'cursor', account: 'c1d2e3f4a5b6', status: 'ok', readAt: at(-1),
      windows: [{ kind: 'month', pct: 81, resetsAt: DEC1() }, { kind: 'pool', pool: 'cursor', pct: 41, resetsAt: DEC1() }, { kind: 'pool', pool: 'other', pct: 100, resetsAt: DEC1() }],
      ...o
    });
    const segs = async (cols: number, h: HarnessUsage[], ascii = false) => {
      const { usageSegments } = await import('../src/tui/ui/UsageLine.js');
      const { glyphsFor } = await import('../src/tui/glyphs.js');
      const { fr } = await import('../src/tui/i18n/fr.js');
      const { usageGroups } = await import('@ledge/fleet');
      const groups = usageGroups(new Map([['local', state(h)]]), () => true, Date.now());
      return usageSegments(groups, { wide: cols >= 120, threshold: 0.8, now: Date.now(), lang: 'fr', label: () => 'Local', t: fr as never, g: glyphsFor(ascii ? { LEDGE_TUI_ASCII: '1' } : {}) }).map(x => x[0]).join('');
    };
    it('foot line: ◇ Mois, % and reset at 120 columns, the pool past the threshold, nothing below', async () => {
      const w = await segs(120, [cursor()]);
      expect(w).toContain('◇ Mois');
      expect(w).toContain('81%');
      expect(w).toContain('↺1 déc.');
      expect(w).toContain('Autres');
      expect(w).toContain('100%');
      expect(w).not.toContain('Cursor');
      const n = await segs(80, [cursor()]);
      expect(n).toContain('mois 81%');
      expect(n).not.toContain('↺');
    });
    it('foot line: weekly plan, unread, expired, ASCII mark', async () => {
      expect(await segs(80, [cursor({ windows: [{ kind: 'seven_day', pct: 30, resetsAt: at(60 * 24 * 5) }] })])).toContain('sem 30%');
      expect(await segs(120, [cursor({ windows: [] })])).toContain('◇ limite non lue');
      expect(await segs(120, [cursor({ status: 'expired', windows: [] })])).toContain('session expirée : reconnectez-vous dans Cursor Agent');
      expect(await segs(80, [cursor({ status: 'expired', windows: [] })])).toContain('reconnectez-vous');
      expect(await segs(120, [cursor()], true)).toContain('<> Mois');
    });
    it('the screens: the worst alert on the foot line, and every window in Settings', async () => {
      const tui = await startTui({ sessions: sessions() });
      try {
        await tui.resize(200, 34);
        tui.daemon.push(state([cursor()], [
          { id: 'cm', harness: 'cursor', account: 'c1d2e3f4a5b6', window: { kind: 'month', pct: 81, resetsAt: DEC1() }, level: 'threshold', at: at(0) },
          { id: 'co', harness: 'cursor', account: 'c1d2e3f4a5b6', window: { kind: 'pool', pool: 'other', pct: 100, resetsAt: DEC1() }, level: 'full', at: at(-12) }
        ]));
        await until(() => tui.frame().includes('Autres modèles atteinte'));
        const f = tui.frame();
        // The limit reached goes first, before the newer one past the threshold.
        expect(f).toMatch(/Cursor Agent · Autres modèles atteinte · reprend le 1 déc\. \+1/);
        expect(f).not.toContain('total du mois à 81 %');
        await tui.press('4');
        await until(() => tui.frame().includes('LIMITES'));
        const s = tui.frame();
        expect(s).toMatch(/Total · mois +█+░* +81 %/);
        expect(s).toMatch(/Cursor +█+░* +41 %/);
        expect(s).toMatch(/Autres +█+ +100 %/);
      } finally { await tui.cleanup(); }
    });

    it('in English: Month, ↺1 Dec, Others on the foot line, then the alert « resumes on 1 Dec » in its place', async () => {
      const tui = await startTui({ sessions: sessions(), lang: 'en' });
      try {
        await tui.resize(200, 34);
        tui.daemon.push(state([cursor()], [
          { id: 'co', harness: 'cursor', account: 'c1d2e3f4a5b6', window: { kind: 'pool', pool: 'other', pct: 100, resetsAt: DEC1() }, level: 'full', at: at(-12) }
        ]));
        await until(() => tui.frame().includes('Cursor Agent · Other models reached · resumes on 1 Dec'));
        expect(tui.frame()).not.toMatch(/resumes on 1 Dec \+1/);
        tui.daemon.push(state([cursor()]));
        await until(() => /◇ Month █+░* 81% ↺1 Dec +Others █+ 100%/.test(tui.frame()));
      } finally { await tui.cleanup(); }
    });
  });

  describe('Antigravity CLI', () => {
    const agy = (o: Partial<HarnessUsage> = {}): HarnessUsage => ({
      harness: 'agy', account: null, status: 'ok', readAt: at(-2),
      windows: [
        { kind: 'five_hour', pct: 7, resetsAt: at(120) },
        { kind: 'seven_day', pct: 2, resetsAt: monday() },
        { kind: 'pool', pool: 'third_party_5h', pct: 0, resetsAt: null },
        { kind: 'pool', pool: 'third_party_week', pct: 0, resetsAt: null }
      ],
      ...o
    });
    const renderSegs = async (cols: number, map: ReadonlyMap<string, UsageStateMessage>, opts: { ascii?: boolean; lang?: 'fr' | 'en'; alerts?: UsageStateMessage['alerts'] } = {}) => {
      const { usageSegments } = await import('../src/tui/ui/UsageLine.js');
      const { glyphsFor } = await import('../src/tui/glyphs.js');
      const { fr } = await import('../src/tui/i18n/fr.js');
      const { en } = await import('../src/tui/i18n/en.js');
      const { usageGroups } = await import('@ledge/fleet');
      const lang = opts.lang ?? 'fr';
      const groups = usageGroups(map, () => true, Date.now());
      return usageSegments(groups, {
        wide: cols >= 120, threshold: 0.8, now: Date.now(), lang,
        label: id => (id === 'vm' ? 'VM' : 'Local'),
        t: (lang === 'en' ? en : fr) as never,
        g: glyphsFor(opts.ascii ? { LEDGE_TUI_ASCII: '1' } : {}),
        alerts: opts.alerts
      });
    };
    const lineOf = (segs: readonly (readonly [string, string, boolean?])[]) => segs.map(x => x[0]).join('');

    it('foot line: ✦ in blue at 120 and 80 cols, ASCII +, hot 3P pool in FR and EN, and PAYG', async () => {
      const { C } = await import('../src/tui/theme.js');
      const wideSegs = await renderSegs(120, new Map([['local', state([agy()])]]));
      expect(wideSegs[0]).toEqual(['✦ ', C.blue, false]);
      const wide = lineOf(wideSegs);
      expect(wide).toMatch(/✦ 5 h ░+ 7% ↺\d\d:\d\d +Semaine ░+ 2% ↺\S+/);
      expect(wide).not.toContain('Local');
      expect(wide).not.toContain('Tiers');

      const narrow = lineOf(await renderSegs(80, new Map([['local', state([agy()])]])));
      expect(narrow).toMatch(/✦ 5 h 7% ↺\d\d:\d\d +sem 2%/);
      expect(narrow).not.toContain('░');

      // ASCII fallback uses '+'.
      const ascii = lineOf(await renderSegs(120, new Map([['local', state([agy()])]]), { ascii: true }));
      expect(ascii).toMatch(/^\+ 5 h \.+ 7% @\d\d:\d\d +Semaine \.+ 2% @\S+/);

      // Hot third-party pools surface in the foot line (FR & EN).
      const hotAgy = agy({
        windows: [
          { kind: 'five_hour', pct: 12, resetsAt: at(120) },
          { kind: 'seven_day', pct: 19, resetsAt: monday() },
          { kind: 'pool', pool: 'third_party_5h', pct: 84, resetsAt: at(90) },
          { kind: 'pool', pool: 'third_party_week', pct: 95, resetsAt: monday() }
        ]
      });
      const hotFr = lineOf(await renderSegs(120, new Map([['local', state([hotAgy])]])));
      expect(hotFr).toMatch(/Tiers 5 h █+░* 84% +Tiers sem\. █+░* 95%/);
      const hotEn = lineOf(await renderSegs(120, new Map([['local', state([hotAgy])]]), { lang: 'en' }));
      expect(hotEn).toMatch(/3P 5 h █+░* 84% +3P wk █+░* 95%/);

      // PAYG account (ok + windows: []): « sans quota fixe » / « no fixed quota ».
      expect(lineOf(await renderSegs(120, new Map([['local', state([agy({ windows: [] })])]])))).toBe('✦ sans quota fixe');
      expect(lineOf(await renderSegs(120, new Map([['local', state([agy({ windows: [] })])]]), { lang: 'en' }))).toBe('✦ no fixed quota');
    });

    it('multi-machine naming: 1 machine unnamed, 2 machines named, and per-machine alert replacement', async () => {
      const reset = at(95);
      const single = lineOf(await renderSegs(120, new Map([['local', state([agy()])]])));
      expect(single).not.toContain('Local');

      const twoMap = new Map([
        ['local', state([agy({ windows: [{ kind: 'five_hour', pct: 14, resetsAt: at(120) }, { kind: 'seven_day', pct: 8, resetsAt: monday() }] })])],
        ['vm', state([agy({ windows: [{ kind: 'five_hour', pct: 100, resetsAt: reset }, { kind: 'seven_day', pct: 40, resetsAt: monday() }] })])]
      ]);
      const both = lineOf(await renderSegs(120, twoMap));
      expect(both).toMatch(/✦ Local 5 h \S+ 14%/);
      expect(both).toMatch(/✦ VM 5 h \S+ 100%/);

      const vmAlert = { id: 'agy5', harness: 'agy' as const, account: null, window: { kind: 'five_hour' as const, pct: 100, resetsAt: reset }, level: 'full' as const, at: at(0) };
      const withAlert = lineOf(await renderSegs(120, twoMap, { alerts: [vmAlert] }));
      expect(withAlert).toMatch(/✦ Local 5 h \S+ 14%/);
      expect(withAlert).toContain('Antigravity CLI · 5 h atteinte');
      expect(withAlert).not.toContain('✦ VM');
    });

    it('loading, stale, unreachable, expired and Gemini/3P alerts in FR and EN', async () => {
      expect(lineOf(await renderSegs(120, new Map([['local', state([agy({ status: 'loading', readAt: null, windows: [] })])]])))).toBe('✦ lecture…');
      expect(lineOf(await renderSegs(120, new Map([['local', state([agy({ status: 'stale', readAt: at(-18) })])]])))).toMatch(/✦ 5 h .* il y a 18 min/);
      expect(lineOf(await renderSegs(120, new Map([['local', state([agy({ status: 'unreachable', readAt: at(-12) })])]])))).toMatch(/✦ 5 h .* injoignable/);
      expect(lineOf(await renderSegs(120, new Map([['local', state([agy({ status: 'expired', windows: [] })])]])))).toContain('session expirée : reconnectez-vous dans Antigravity CLI');
      expect(lineOf(await renderSegs(80, new Map([['local', state([agy({ status: 'expired', windows: [] })])]])))).toContain('reconnectez-vous');

      const { alertText } = await import('../src/tui/ui/UsageLine.js');
      const { fr } = await import('../src/tui/i18n/fr.js');
      const { en } = await import('../src/tui/i18n/en.js');
      const now = Date.now();
      const gemAlert = { id: 'ag5', harness: 'agy' as const, account: null, window: { kind: 'five_hour' as const, pct: 86, resetsAt: at(65) }, level: 'threshold' as const, at: at(0) };
      const p5Alert = { id: 'a3p5', harness: 'agy' as const, account: null, window: { kind: 'pool' as const, pool: 'third_party_5h' as const, pct: 100, resetsAt: at(65) }, level: 'full' as const, at: at(-5) };
      const pwAlert = { id: 'a3pw', harness: 'agy' as const, account: null, window: { kind: 'pool' as const, pool: 'third_party_week' as const, pct: 88, resetsAt: monday() }, level: 'threshold' as const, at: at(-10) };

      expect(alertText(gemAlert, fr as never, 'fr', now)).toMatch(/^Antigravity CLI · 5 h à 86 % · remise \d\d:\d\d$/);
      expect(alertText(p5Alert, fr as never, 'fr', now)).toMatch(/^Antigravity CLI · Claude\/GPT 5 h atteinte · reprend \d\d:\d\d$/);
      expect(alertText(pwAlert, fr as never, 'fr', now)).toMatch(/^Antigravity CLI · Claude\/GPT semaine à 88 % · remise /);
      expect(alertText(p5Alert, en as never, 'en', now)).toMatch(/^Antigravity CLI · Claude\/GPT 5 h reached · resumes \d\d:\d\d$/);
      expect(alertText(pwAlert, en as never, 'en', now)).toMatch(/^Antigravity CLI · Claude\/GPT week at 88 % · resets /);
    });

    it('screens: worst alert on foot line and Settings detail (with pools, Gemini-only, PAYG, FR & EN)', async () => {
      const tui = await startTui({ sessions: sessions() });
      try {
        await tui.resize(160, 34);
        const hot = agy({
          windows: [
            { kind: 'five_hour', pct: 86, resetsAt: at(65) },
            { kind: 'seven_day', pct: 22, resetsAt: monday() },
            { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: at(65) },
            { kind: 'pool', pool: 'third_party_week', pct: 45, resetsAt: monday() }
          ]
        });
        tui.daemon.push(state([hot], [
          { id: 'ag5', harness: 'agy', account: null, window: { kind: 'five_hour', pct: 86, resetsAt: at(65) }, level: 'threshold', at: at(0) },
          { id: 'a3p5', harness: 'agy', account: null, window: { kind: 'pool', pool: 'third_party_5h', pct: 100, resetsAt: at(65) }, level: 'full', at: at(-5) }
        ]));
        await until(() => tui.frame().includes('Claude/GPT 5 h atteinte'));
        expect(tui.frame()).toMatch(/Antigravity CLI · Claude\/GPT 5 h atteinte · reprend \d\d:\d\d \+1/);

        // Open Settings: full detail with Gemini & Tiers labels.
        await tui.press('4');
        await until(() => tui.frame().includes('Gemini 5 h'));
        const s = tui.frame();
        expect(s).toMatch(/Antigravity CLI · Local +lu il y a \d+ (s|min)/);
        expect(s).toMatch(/Gemini 5 h +█+░* +86 %/);
        expect(s).toMatch(/Gemini sem\. +█+░* +22 %/);
        expect(s).toMatch(/Tiers 5 h +█+ +100 %/);
        expect(s).toMatch(/Tiers sem\. +█+░* +45 %/);

        // Gemini-only (no pools): uses standard « Semaine » label.
        tui.daemon.push(state([agy({ windows: [{ kind: 'seven_day', pct: 34, resetsAt: monday() }] })]));
        await until(() => /Semaine +█+░* +34 %/.test(tui.frame()));
        expect(tui.frame()).not.toContain('Gemini sem.');

        // PAYG: shows « sans quota fixe ».
        tui.daemon.push(state([agy({ windows: [] })]));
        await until(() => tui.frame().includes('sans quota fixe'));
      } finally { await tui.cleanup(); }

      // English Settings detail.
      const tuiEn = await startTui({ sessions: sessions(), lang: 'en' });
      try {
        await tuiEn.resize(160, 34);
        await tuiEn.press('4');
        tuiEn.daemon.push(state([agy()]));
        await until(() => tuiEn.frame().includes('Gemini 5 h'));
        const s = tuiEn.frame();
        expect(s).toMatch(/Gemini 5 h +[█░]+ +7 %/);
        expect(s).toMatch(/Gemini wk +[█░]+ +2 %/);
        expect(s).toMatch(/3P 5 h +░+ +0 %/);
        expect(s).toMatch(/3P wk +░+ +0 %/);

        tuiEn.daemon.push(state([agy({ windows: [] })]));
        await until(() => tuiEn.frame().includes('no fixed quota'));
      } finally { await tuiEn.cleanup(); }
    });
  });
});
