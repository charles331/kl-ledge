import type { Page } from '@playwright/test';
import type { Session } from '@ledge/protocol';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session } from './daemon';
import { realFonts } from './fonts';

// Issue #64, lots 2 and 3: the agent's mode in the reply field's footer, its list and the confirmation before auto mode
// (docs/mockups/ledge-decision-mode.md §2 and §3, approved « all a »).
// Rex (Claude Code) and Nova (Codex) are the mockup's footer scenes, with the mode the daemon sends (`permissionMode`).
// SHOTS=<dir> saves the footer at 2×, as the mockup's « pied » and « nova » captures.
test.use({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
test.setTimeout(90_000);

const AT = new Date().toISOString();
const ctx = (used: number) => ({ used, window: 200_000, at: AT });
const sessions = (fr: boolean): Session[] => [
  session('rex', { name: 'Rex', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'fix/relay-push', model: 'claude-opus-5-5', context: ctx(62_000), state: 'idle', permissionMode: 'default', topic: fr ? 'Relancer les notifications perdues' : 'Retry the lost notifications' }),
  session('mila', { name: 'Mila', tool: 'claude', project: 'ledge', cwd: '/w/ledge', branch: 'feat/retry-queue', model: 'claude-opus-5-5', context: ctx(48_000), state: 'idle', permissionMode: 'plan', topic: fr ? 'File de nouvelles tentatives' : 'Retry queue' }),
  session('nova', { name: 'Nova', tool: 'codex', project: 'ledge', cwd: '/w/ledge', branch: 'feat/export-csv', model: 'gpt-5.5-codex', context: ctx(40_000), state: 'idle', permissionMode: 'default', topic: fr ? 'Export CSV des appareils' : 'Devices CSV export' })
];

async function open(page: Page, theme: 'dark' | 'light', lang: 'fr' | 'en', name: string) {
  await seedAtelier(page);
  await realFonts(page);
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('desktop.lang', l!); localStorage.setItem('desktop.theme', t!); } catch { /* about:blank */ } }, [theme, lang]);
  const daemon = await fakeDaemon(page, sessions(lang === 'fr'));
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 30_000 });
  await page.locator('.ide-explorer').getByRole('button', { name: new RegExp(`^${name}`) }).first().dblclick();
  await expect(page.locator('.session-page')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  return daemon;
}

/** The reply field's footer at 2×, framed as the mockup's « foot » captures. */
async function foot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  const bar = (await page.locator('.ide-bar').last().boundingBox())!;
  // The list, when it is open: boundingBox() would wait for one.
  const menu = await page.locator('.mode-menu').count() ? await page.locator('.mode-menu').boundingBox() : null;
  const y = Math.min(bar.y - 60, menu ? menu.y - 12 : Infinity);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, clip: { x: bar.x - 20, y, width: Math.max(bar.width, 520) + 40, height: bar.y + bar.height + 16 - y } });
}

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`Rex's and Nova's mode in the footer, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    await open(page, theme, lang, 'Rex');
    const chip = page.locator('.ide-bar .ide-bar-mode').last();
    await expect(chip).toHaveText(fr ? 'Manuel' : 'Manual');
    // The mockup's size (decision.css .dm-chip), not the bar's 11.5px.
    await expect(chip).toHaveCSS('font-size', '12px');
    await expect(chip).toHaveAttribute('title', fr ? 'Mode de Rex : cliquez pour le changer' : 'Rex’s mode: click to change it');
    // After the context gauge, on the same line.
    const gauge = (await page.locator('.ide-bar .ide-bar-ctx').last().boundingBox())!;
    const box = (await chip.boundingBox())!;
    expect(box.x).toBeGreaterThan(gauge.x + gauge.width);
    expect(Math.abs(box.y + box.height / 2 - (gauge.y + gauge.height / 2))).toBeLessThan(2);
    await foot(page, `pied-${theme}-${lang}`);
    await page.locator('.ide-explorer').getByRole('button', { name: /^Nova/ }).first().dblclick();
    await expect(page.locator('.ide-bar .ide-bar-mode').last()).toHaveAttribute('title', fr ? 'Le mode de Codex se change dans son terminal.' : 'Codex’s mode is changed in its terminal.');
    await foot(page, `nova-${theme}-${lang}`);
  });
}

for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`the list and a switch, the confirmation before auto mode, ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    const daemon = await open(page, theme, lang, 'Mila');
    const chip = page.locator('.ide-bar button.ide-bar-mode').last();
    await chip.click();
    const list = page.getByRole('listbox', { name: fr ? 'Mode de l’agent' : 'Agent mode' });
    await expect(list.getByRole('option')).toHaveText(fr
      ? ['ManuelDemande avant chaque écriture et chaque commande.', 'Modifications autoÉcrit les fichiers sans demander, demande avant les commandes.', 'PlanLit et propose un plan. N’écrit rien avant votre accord.✓', 'AutoDécide seul, ne demande presque plus rien.']
      : ['ManualAsks before every write and every command.', 'Auto editsWrites files without asking, asks before commands.', 'PlanReads and proposes a plan. Writes nothing before your go.✓', 'AutoDecides on its own, hardly asks anything.']);
    // Above the chip, from its left edge.
    const lb = (await list.boundingBox())!, cb = (await chip.boundingBox())!;
    expect(lb.y + lb.height).toBeLessThan(cb.y);
    expect(Math.abs(lb.x - cb.x)).toBeLessThan(1);
    await foot(page, `liste-${theme}-${lang}`);
    // Manual: sent at once; the chip waits dimmed, then shows what the terminal says.
    await list.getByRole('option').first().click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'session.mode')).toEqual([{ type: 'session.mode', id: 'mila', mode: 'default' }]);
    await expect(chip).toHaveAttribute('aria-busy', 'true');
    await expect(chip).toHaveCSS('opacity', '0.5');
    daemon.push({ type: 'session.mode.changed', id: 'mila', mode: 'default' });
    daemon.upsert({ ...sessions(fr)[1]!, permissionMode: 'default' });
    await expect(chip).toHaveText(fr ? 'Manuel' : 'Manual');
    await expect(chip).not.toHaveAttribute('aria-busy');
    // Auto: the confirmation first.
    await chip.click();
    await page.getByRole('listbox').getByRole('option').last().click();
    const dialog = page.getByRole('alertdialog', { name: fr ? 'Passer Mila en mode auto ?' : 'Switch Mila to auto mode?' });
    await expect(dialog).toContainText(fr ? 'Claude Code décidera seul des prochaines demandes de Mila, commandes comprises. Ledge ne vous les présentera plus.' : 'Claude Code will decide Mila’s next requests on its own, commands included. Ledge will no longer show them to you.');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/confirmer-${theme}-${lang}.png` });
    await dialog.getByRole('button', { name: fr ? 'Passer en mode auto' : 'Switch to auto mode' }).click();
    await expect.poll(() => daemon.received.filter(m => m.type === 'session.mode').length).toBe(2);
    // The terminal did not follow: the sentence under the field.
    daemon.push({ type: 'error', id: 'mila', request: 'session.mode', code: 'not_changed', message: 'still default' });
    await expect(page.locator('.mode-failed[role=alert]')).toHaveText(fr ? 'Le mode de Mila n’a pas changé : son terminal affiche toujours Manuel.' : 'Mila’s mode did not change: its terminal still shows Manual.');
    if (process.env.SHOTS) {
      const bar = (await page.locator('.ide-bar').last().boundingBox())!;
      await page.screenshot({ path: `${process.env.SHOTS}/echec-${theme}-${lang}.png`, clip: { x: bar.x - 20, y: bar.y - 80, width: Math.max(bar.width, 520) + 40, height: 140 } });
    }
  });
}

// §2 bis (approved 2026-12-21): the two modes Ledge never offers, read-only, their hover saying what they do.
for (const theme of ['dark', 'light'] as const) for (const lang of ['fr', 'en'] as const) {
  test(`« Sans contrôle » and « Sans demande », ${theme} ${lang}`, async ({ page }) => {
    const fr = lang === 'fr';
    const daemon = await open(page, theme, lang, 'Rex');
    const rex = sessions(fr)[0]!;
    const chip = page.locator('.ide-bar .ide-bar-mode').last();
    for (const [wire, name, file, about] of [
      ['bypassPermissions', fr ? 'Sans contrôle' : 'No checks', 'sans-controle', fr ? 'Exécute tout sans rien demander : rien n’est vérifié.' : 'Runs everything without asking: nothing is checked.'],
      ['dontAsk', fr ? 'Sans demande' : 'Don’t ask', 'sans-demande', fr ? 'Refuse tout ce qui n’est pas déjà autorisé, sans demander.' : 'Denies anything not already allowed, without asking.']
    ] as const) {
      daemon.upsert({ ...rex, permissionMode: wire });
      await expect(chip).toHaveText(name);
      await expect(chip).toHaveAttribute('title', `${about} ${fr ? 'Le mode de Claude Code se change dans son terminal.' : 'Claude Code’s mode is changed in its terminal.'}`);
      await foot(page, `${file}-${theme}-${lang}`);
    }
  });
}
