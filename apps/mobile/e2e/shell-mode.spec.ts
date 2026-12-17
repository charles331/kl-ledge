// The shell mode « ! » on the phone (docs/mockups/ledge-shell-mode-phone-tui.md §1, approved by the owner on 2026-12-17), on the
// real app with a fake PC: the app says it reads `shell` items, draws their cards (Claude Code's without a code, Codex's
// failure with its code), puts its field in shell mode, and sends a « ! » that the PC's card then stands for. SHOTS=<dir>
// saves each screen of the mockup's phone column (tel-*), dark and light, French and English.
import { devices, expect, test, type Page } from '@playwright/test';
import type { PhoneClientMessage, ThreadItem } from '@ledge/protocol';
import { copyFor, type Lang } from '../src/copy';
import { startHarness, type Harness } from './harness';
import { hasWebkit } from './webkit';

const { defaultBrowserType: _phone, ...iPhone13 } = devices['iPhone 13'];
test.skip(({ browserName }) => browserName === 'webkit' && !hasWebkit, 'WebKit is not installed');
test.describe.configure({ mode: 'serial' });
test.use(iPhone13);

const T0 = Date.now() - 1_800_000;
const at = (m: number) => new Date(T0 + m * 60_000).toISOString();
const base = { project: 'ledge', repo: 'ledge', helpers: [], startedAt: at(0), lastActivityAt: at(20), unread: false };
const rex = { ...base, id: 's-rex', name: 'Rex', tool: 'claude' as const, title: 'Rex · ledge', state: 'idle' as const, branch: 'feat/shell-mode' };
const echo = { ...base, id: 's-echo', name: 'Echo', tool: 'codex' as const, project: 'synapse', repo: 'synapse', title: 'Echo · synapse', state: 'working' as const, branch: 'test/notifications' };

const TESTS = ['> desktop@0.73.4 test /w/ledge/apps/desktop', '> vitest run reply', '',
  ' ✓ test/reply.test.tsx > the field sends what is typed', ' ✓ test/reply.test.tsx > a refused send gives its text back',
  ' ✓ test/reply.test.tsx > « /btw » turns the field into an aside', ' ✓ test/reply.test.tsx > « ! » turns the field into a shell command',
  ' ✓ test/reply.test.tsx > the shell mode waits for a request to close', ' ✓ test/reply.test.tsx > Codex takes « ! » too',
  ' ✓ test/reply-images.test.tsx > the chips go with the text', ' ✓ test/reply-images.test.tsx > a dialog keeps the images back',
  ' ✓ test/reply-slash.test.tsx > the list opens on « / »', ' ✓ test/reply-slash.test.tsx > a blocked command does not go', '',
  ' Test Files  3 passed (3)', '      Tests  11 passed (11)', '   Start at  10:41:52', '   Duration  14.21s'].join('\n');
const STATUS = ' M apps/desktop/src/session/Reply.tsx\n M apps/desktop/src/i18n/fr.ts\n?? apps/desktop/test/reply-shell.test.tsx';
const TYPECHECK = '> desktop@0.73.4 typecheck /w/ledge/apps/desktop\n> tsc --noEmit\n\ntest/reply-shell.test.tsx(14,22): error TS2345: Argument of type \'"!ls"\' is not assignable to parameter of type \'Draft\'.\n ELIFECYCLE  Command failed with exit code 2.';
const NOTIFY = ' FAIL  test/notify.test.ts > an expired subscription is dropped\nAssertionError: expected 410 to be 404\n ❯ test/notify.test.ts:42:24\n\n Test Files  1 failed | 1 passed (2)\n      Tests  1 failed | 2 passed (3)';

const tool = (id: string, m: number, turn: number, name: string, label: string, status: 'success' | 'running' = 'success'): ThreadItem => ({ kind: 'tool', id, at: at(m), turn, tool: name, label, status, files: [] });
const shell = (id: string, m: number, turn: number, command: string, extra: Partial<Extract<ThreadItem, { kind: 'shell' }>> = {}): ThreadItem =>
  ({ kind: 'shell', id, at: at(m), turn, command, status: 'success', ...extra });
const rexHead = (fr: boolean): ThreadItem[] => [
  { kind: 'prompt', id: 'p1', at: at(1), turn: 1, text: fr ? 'Le typecheck du desktop casse depuis le dernier merge. Regarde.' : 'The desktop typecheck breaks since the last merge. Have a look.' },
  tool('t1', 2, 1, 'Bash', 'pnpm --filter desktop typecheck'), tool('t2', 2, 1, 'Read', 'Reply.tsx'), tool('t3', 3, 1, 'Edit', 'Reply.tsx'), tool('t4', 3, 1, 'Bash', 'pnpm --filter desktop typecheck'),
  { kind: 'reply', id: 'r1', at: at(4), turn: 1, text: fr ? 'Le typecheck repasse : `btw` lisait `canAct` avant sa déclaration. Je n’ai rien commité.' : 'The typecheck passes again: `btw` read `canAct` before it was declared. I committed nothing.' }
];
const threads = (fr: boolean): Record<string, ThreadItem[]> => ({
  'rex-claude': [...rexHead(fr),
    shell('s1', 8, 2, 'git status --short', { durationMs: 40, output: STATUS }),
    // Claude Code gives no exit code and mixes stderr into the output: no failure sign (« 1a »).
    shell('s2', 10, 3, 'pnpm --filter desktop typecheck', { durationMs: 6900, output: TYPECHECK }),
    { kind: 'reply', id: 'r3', at: at(11), turn: 3, text: fr ? 'Le typecheck échoue dans `reply-shell.test.tsx` : le test passe une chaîne là où `type` attend un `Draft`. Je corrige ?' : 'The typecheck fails in `reply-shell.test.tsx`: the test passes a string where `type` expects a `Draft`. Shall I fix it?' }],
  'rex-long': [...rexHead(fr), shell('s5', 12, 2, 'pnpm --filter desktop test reply', { durationMs: 14_200, output: TESTS })],
  'rex-plain': rexHead(fr),
  'echo': [
    { kind: 'prompt', id: 'e1', at: at(1), turn: 1, text: fr ? 'Écris les tests des notifications du relais.' : 'Write the tests for the relay’s notifications.' },
    tool('e2', 2, 1, 'shell', 'rg -n notify src/relay'), tool('e3', 2, 1, 'apply_patch', 'test/notify.test.ts'), tool('e3b', 3, 1, 'shell', 'pnpm test notify'),
    { kind: 'reply', id: 'e4', at: at(4), turn: 1, text: fr ? 'Les tests sont écrits dans `test/notify.test.ts` : un envoi, un relais coupé, un abonnement expiré.' : 'The tests are in `test/notify.test.ts`: a send, a relay cut off, an expired subscription.' },
    shell('e5', 6, 2, 'pnpm test notify', { status: 'failed', exitCode: 1, durationMs: 2400, output: NOTIFY }),
    { kind: 'prompt', id: 'e6', at: at(8), turn: 3, text: fr ? 'Corrige le test de l’abonnement expiré.' : 'Fix the expired subscription test.' },
    tool('e7', 9, 3, 'shell', 'sed -n 30,50p test/notify.test.ts'), tool('e8', 9.5, 3, 'apply_patch', 'test/notify.test.ts'),
    // A « ! » typed in Codex's terminal while it works sits at its moment, between its actions (« 3a »).
    shell('e9', 10, 3, 'git diff --stat', { durationMs: 90, output: ' test/notify.test.ts | 3 ++-\n 1 file changed, 2 insertions(+), 1 deletion(-)' }),
    tool('e10', 11, 3, 'shell', 'pnpm test notify', 'running')]
});

let h: Harness;
test.beforeEach(async () => { h = await startHarness(); });
test.afterEach(async () => { await h?.close(); });
const sent = () => h.pc.received.map((t) => JSON.parse(t) as PhoneClientMessage);

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}
async function open(page: Page, theme: 'dark' | 'light', lang: Lang, session: typeof rex | typeof echo, thread: ThreadItem[]) {
  h.daemon.sessions = [session];
  h.daemon.threads = { [session.id]: thread };
  await page.addInitScript(([t, l]) => { try { localStorage.setItem('ledge.theme', t!); localStorage.setItem('mobile.lang', l!); } catch { /* ignore */ } }, [theme, lang]);
  await page.goto(h.url);
  const c = copyFor(lang);
  await page.getByRole('link', { name: c.login.github }).click();
  await page.getByRole('button', { name: c.recover.code }).click();
  await h.pc.code();
  await page.getByRole('button', { name: c.compare.same }).click();
  h.pc.ok();
  await page.getByRole('link', { name: c.compare.seePending }).click();
  await page.evaluate(x => { location.hash = x; }, `#/thread/${session.id}`);
  await expect(page.locator('main').first()).toBeVisible();
  await expect(page.getByText((thread[0] as { text: string }).text)).toBeVisible();
}

for (const lang of ['fr', 'en'] as const) {
  for (const theme of ['dark', 'light'] as const) {
    const fr = lang === 'fr', C = copyFor(lang), S = C.thread.shell, n = `${theme}-${lang}`;
    test.describe(`${theme}, ${lang}`, () => {
      test('the cards: Claude Code\'s without a code, a long output folded then unfolded, Codex\'s failure and its « ! » mid-turn', async ({ page }) => {
        await open(page, theme, lang, rex, threads(fr)['rex-claude']!);
        const types = sent().map(m => m.type);
        expect(sent().find(m => m.type === 'client.hello')).toEqual({ type: 'client.hello', thread: ['shell'] });
        expect(types.indexOf('client.hello')).toBeLessThan(types.indexOf('snapshot.request'));
        const cards = page.locator('.sh-row');
        await expect(cards).toHaveCount(2);
        await expect(cards.nth(1).locator('.sh-meta')).toHaveText(fr ? '6,9 s' : '6.9 s');
        await expect(page.locator('.sh-row.failed, .sh-code')).toHaveCount(0);
        await shot(page, `tel-claude-${n}`);

        h.daemon.threads = { [rex.id]: threads(fr)['rex-long']! };
        await page.reload();
        await expect(page.getByRole('button', { name: S.above(10) })).toBeVisible();
        await shot(page, `tel-long-${n}`);
        await page.getByRole('button', { name: S.above(10) }).click();
        await expect(page.getByRole('button', { name: S.fold })).toBeVisible();
        await page.locator('.sh-row').scrollIntoViewIfNeeded();
        await shot(page, `tel-deplie-${n}`);
      });

      test('Codex: a failure with its code, a « ! » typed mid-turn at its place', async ({ page }) => {
        await open(page, theme, lang, echo, threads(fr).echo!);
        const failed = page.locator('.sh-row.failed');
        await expect(failed.locator('.sh-meta')).toHaveText(fr ? 'code 1 · 2,4 s' : 'exit 1 · 2.4 s');
        await shot(page, `tel-codex-${n}`);
      });

      test('the field in shell mode, a « ! » sent, taken, then running', async ({ page }) => {
        await open(page, theme, lang, rex, threads(fr)['rex-plain']!);
        const field = page.getByLabel(C.thread.composer.label('Rex'));
        await field.fill('!git log -5');
        await expect(page.locator('.sh-note')).toContainText(S.note('Rex'));
        await expect(page.getByRole('group', { name: C.thread.composer.quickLabel })).toHaveCount(0);
        await expect(page.getByRole('button', { name: C.images.attach })).toBeDisabled();
        await shot(page, `tel-saisie-${n}`);
        await page.getByRole('button', { name: S.run }).click();
        await expect.poll(() => sent().find(m => m.type === 'session.reply')).toMatchObject({ id: rex.id, text: '!git log -5' });
        await expect(page.locator('.sh-row')).toContainText(C.thread.delivery.sending);
        await shot(page, `tel-envoi-${n}`);
        const op = (sent().find(m => m.type === 'session.reply') as { op: string }).op;
        await h.pc.send({ type: 'operation.result', op, status: 'applied' });
        await h.pc.send({ type: 'session.thread.item', id: rex.id, item: shell('run', 21, 2, 'git log -5', { status: 'running', at: new Date().toISOString() }) });
        await expect(page.locator('.sh-row')).toHaveCount(1);
        await expect(page.locator('.sh-row .sh-wait')).toHaveText(S.running);
        await expect(page.getByText(C.thread.composer.status.taken)).toBeVisible();
        await shot(page, `tel-encours-${n}`);
      });
    });
  }
}
