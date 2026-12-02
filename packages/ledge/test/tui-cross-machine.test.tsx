import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import type { ThreadItem } from '@ledge/protocol';
import { until } from './helpers.js';
import { startTui } from './tui-fixture.js';
import { fr } from '../src/tui/i18n/fr.js';
import { en } from '../src/tui/i18n/en.js';
import { glyphsFor } from '../src/tui/glyphs.js';
import { markRig, selectedRig, threadView, whoSegs } from '../src/tui/model/thread.js';
import { C } from '../src/tui/theme.js';

/** Sessions on other machines in a thread of `ledge tui` (docs/mockups/ledge-cross-machine.html, scenario 3). */
const text = (lines: { text: string }[][]) => lines.map(l => l.map(s => s.text).join(''));
const T = (s: number) => new Date(Date.parse('2026-12-02T18:00:00.000Z') + s * 1000).toISOString();
const o = { t: fr, g: glyphsFor({}), width: 80, diffs: false, unfolded: false };

const thread: ThreadItem[] = [
  { kind: 'prompt', id: 'p1', at: T(0), turn: 1, text: 'Prépare la VM de test' },
  { kind: 'received', id: 'r1', at: T(1), turn: 1, from: 'PC:Nova', text: 'Lance les tests e2e sur la VM, puis dis-moi.' },
  { kind: 'sent', id: 's1', at: T(2), turn: 1, to: 'PC:Nova', status: 'delivered', text: 'Lancés, je te dis.' },
  { kind: 'notice', id: 'n1', at: T(3), turn: 1, notice: 'other', task: 't-41', name: 'PC:Nova', summary: 'Vérifier le build Windows', text: '<ledge-task …>' }
];

describe('ledge tui: a session on another machine', () => {
  it('is named « Nova (PC) », the machine dim; a local one keeps its bare name', () => {
    expect(whoSegs('PC:Nova')).toEqual([{ text: 'Nova', color: C.fg, bold: true }, { text: ' (PC)', color: C.dim }]);
    expect(whoSegs('Bix')).toEqual([{ text: 'Bix', color: C.fg, bold: true }]);
  });

  it('says who sent, who received and whose task it is', () => {
    const lines = text(threadView(thread, o).lines);
    expect(lines.find(l => l.includes('reçu de'))).toMatch(/✉ reçu de Nova \(PC\)/);
    expect(lines.find(l => l.includes('envoyé à'))).toMatch(/✉ envoyé à Nova \(PC\)/);
    expect(lines.find(l => l.includes('t-41') || l.includes('Vérifier'))).toContain('Tâche de Nova (PC) · Vérifier le build Windows');
    const english = text(threadView(thread, { ...o, t: en }).lines);
    expect(english.find(l => l.includes('Windows'))).toContain('Task from Nova (PC) · ');
    // The mockup's English (scenario 3): « received from », as « sent to ».
    expect(english.find(l => l.includes('received from'))).toMatch(/✉ received from Nova \(PC\)/);
  });

  it('a message received from another machine is selected like an OpenRig element and marked in coral', () => {
    const v = threadView(thread, o);
    expect(v.remote.get('r1')).toBe('PC:Nova');
    expect(v.rig.has('r1')).toBe(false);
    expect(selectedRig(v, 0, v.lines.length - 1)).toBe('r1');
    const marked = markRig(v, 'r1', o.g)[v.heads.get('r1')!]!;
    expect(marked[0]).toEqual({ text: `${o.g.next} `, color: C.coral });
    // A message from this machine is not selected.
    const local = threadView([{ ...thread[1]!, from: 'Bix' } as ThreadItem], o);
    expect(local.remote.size).toBe(0);
    expect(selectedRig(local, 0, local.lines.length - 1)).toBeUndefined();
  });

  it('puts the sender’s address at the head of the bar and keeps today’s keys', async () => {
    const tui = await startTui();
    tui.daemon.thread('bix', thread);
    try {
      await tui.press('j'); await tui.press('j');
      await until(() => tui.frame().includes('BIX · DOCUMENTER'));
      await tui.press('\r');
      await until(() => tui.frame().includes('reçu de Nova (PC)'));
      expect(tui.frame()).toMatch(/▸ ✉ reçu de Nova \(PC\)/);
      expect(tui.frame()).toMatch(/PC:Nova · adresse de l’expéditeur +esc +retour +r +écrire +j k +défiler/);
      expect(tui.frame()).not.toMatch(/b +brut/);
      // The frame as text, to hold against the mockup's scenario 3: PRINT_TUI_CM=<file>.
      if (process.env.PRINT_TUI_CM) writeFileSync(process.env.PRINT_TUI_CM, tui.frame());
    } finally { await tui.cleanup(); }
  });
});
