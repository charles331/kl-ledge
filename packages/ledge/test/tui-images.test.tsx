import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { ClientMessage } from '@ledge/protocol';
import type { ClipboardImage } from '../src/tui/clipboard.js';
import { until } from './helpers.js';
import { startTui } from './tui-fixture.js';
import { linuxOnly } from './platform.js';

const sent = <T extends ClientMessage['type']>(received: ClientMessage[], type: T) => received.filter((m): m is Extract<ClientMessage, { type: T }> => m.type === type);
const ALT_V = '\u001bv';
const ALT_O = '\u001bo';
const BACKSPACE = '\u007f';
const T = (s: number) => new Date(Date.parse('2026-10-09T18:00:00.000Z') + s * 1000).toISOString();

const pasted = (data = 'cGl4ZWxz'): ClipboardImage => ({ image: { mime: 'image/jpeg', data }, width: 1440, height: 900, bytes: 6 });
/** Bix is idle and replyable: j j then ↵ opens it. */
const openBix = async (tui: Awaited<ReturnType<typeof startTui>>) => {
  await tui.press('j'); await tui.press('j');
  await until(() => tui.frame().includes('BIX · DOCUMENTER'));
  await tui.press('\r');
  await until(() => tui.frame().includes('Rien encore') || tui.frame().includes('Regarde'));
};

// Each test starts a TUI and goes through several screens: on a loaded Windows runner that passes vitest's 5 s, while `until` still bounds each step.
describe('ledge tui: images in a session reply', { timeout: 20_000 }, () => {
  it('Alt+V shows a chip, stores the image on the session, and ↵ sends the reply with its id alone', async () => {
    const tui = await startTui({ readImage: async () => pasted() });
    tui.daemon.thread('bix', []);
    try {
      await openBix(tui);
      await tui.press('r');
      await tui.press(ALT_V);
      await until(() => sent(tui.daemon.received, 'attachment.put').length === 1);
      expect(sent(tui.daemon.received, 'attachment.put')[0]).toMatchObject({ id: 'bix', image: { mime: 'image/jpeg', data: 'cGl4ZWxz' } });
      await until(() => tui.frame().includes('▣ capture 1440×900 ✕'));
      await tui.press('\r');
      await until(() => sent(tui.daemon.received, 'session.reply').length === 1);
      const [id] = [...tui.attachments.keys()];
      expect(sent(tui.daemon.received, 'session.reply')[0]).toEqual({ type: 'session.reply', id: 'bix', text: '', attachments: [id] });
    } finally { await tui.cleanup(); }
  });

  it('Backspace on an empty field removes the last chip', async () => {
    const tui = await startTui({ readImage: async () => pasted() });
    tui.daemon.thread('bix', []);
    try {
      await openBix(tui);
      await tui.press('r');
      await tui.press(ALT_V);
      await until(() => tui.frame().includes('▣ capture 1440×900 ✕'));
      await tui.press(BACKSPACE);
      await until(() => !tui.frame().includes('▣ capture 1440×900'));
    } finally { await tui.cleanup(); }
  });

  it('a refused image shows its reason and keeps the send blocked', async () => {
    const tui = await startTui({ readImage: async () => pasted(), refusePut: 'too_large' });
    tui.daemon.thread('bix', []);
    try {
      await openBix(tui);
      await tui.press('r');
      await tui.press(ALT_V);
      await until(() => tui.frame().includes('Image trop lourde, même réduite'));
      await tui.press('\r');
      await new Promise(r => setTimeout(r, 100));
      expect(sent(tui.daemon.received, 'session.reply')).toHaveLength(0);
    } finally { await tui.cleanup(); }
  });

  it('an image over the local cap is a red chip and is never sent', async () => {
    const tui = await startTui({ readImage: async () => ({ ...pasted(), bytes: 2_000_001 }) });
    tui.daemon.thread('bix', []);
    try {
      await openBix(tui);
      await tui.press('r');
      await tui.press(ALT_V);
      await until(() => tui.frame().includes('Image trop lourde, même réduite'));
      expect(sent(tui.daemon.received, 'attachment.put')).toHaveLength(0);
    } finally { await tui.cleanup(); }
  });

  it('no clipboard image says so', async () => {
    const tui = await startTui();
    tui.daemon.thread('bix', []);
    try {
      await openBix(tui);
      await tui.press('r');
      await tui.press(ALT_V);
      await until(() => tui.frame().includes("Pas d'image dans le presse-papiers"));
    } finally { await tui.cleanup(); }
  });

  linuxOnly('hidden-in-native')('o opens the newest image of the exchange: its bytes are fetched into a file handed to the viewer', async () => {
    const opened: Array<{ file: string; bytes: Buffer }> = [];
    const tui = await startTui({ openFile: async file => { opened.push({ file, bytes: readFileSync(file) }); } });
    const id = 'd'.repeat(64);
    const data = Buffer.from('fake png bytes').toString('base64');
    tui.attachments.set(id, { mime: 'image/png', data });
    tui.daemon.thread('bix', [{ kind: 'prompt', id: 'p1', at: T(0), turn: 1, text: 'Regarde', images: [{ id, mime: 'image/png', width: 1440, height: 900, bytes: 212_000, preview: false }] }]);
    try {
      await openBix(tui);
      await until(() => tui.frame().includes('▣ capture 1440×900 · 212 Ko · o ouvrir dans la visionneuse'));
      await tui.press('o');
      await until(() => opened.length === 1);
      expect(opened[0]!.file).toContain(`ledge-images/${id}.png`);
      expect(opened[0]!.bytes.toString()).toBe('fake png bytes');
    } finally { await tui.cleanup(); }
  });
});

