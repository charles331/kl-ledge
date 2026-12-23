import type { OpenRigState, RigGraph, RigSeatPermission, RoleDetail, RoleSummary, Session, SpecDetail, SpecEntry } from '@ledge/protocol';
import { DEVELOPER, FILES } from '../test/openrig-roles-fixture';
import { test, expect, seedAtelier } from './fixtures';
import { fakeDaemon, session, twoProjects } from './daemon';
import { realFonts } from './fonts';
import { installCursor, LEDGE_VERSION, Pointer } from './zz-rec';
import { shoot } from './zz-frame';

// « What's up ? », item `openrig-specs` (#164, docs/mockups/ledge-openrig-screens-complete.html `spec`). Master copy: it runs from
// apps/desktop/e2e/ (docs/whats-up/README.md, « Recording », with V=<this folder> ID=openrig-specs).
// The window is 1180 px wide, as for `openrig-topology`: the list, the spec and its windows then fit in the frame, which stays still.
// « Aligner… » comes before « Lancer… »: the story stays on one spec, then ends on a team that starts.
test.use({ viewport: { width: 1180, height: 600 }, deviceScaleFactor: 1, reducedMotion: 'no-preference', timezoneId: 'Europe/Paris', locale: 'fr-FR' });
test.setTimeout(180_000);

const iso = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const PKG = '/n/@openrig/cli/daemon/specs', REPO = '/w/website/openrig';
const COORDINATOR = 'coord-agent@ledge', OPUS = 'claude-opus-5-5', SONNET = 'claude-sonnet-5-5';
const entry = (n: number, name: string, group: SpecEntry['group'], path: string, o: Partial<SpecEntry> = {}): SpecEntry => ({ id: n.toString(16).padStart(16, '0'), name, group, path, mtime: 1000, ...o });
const shipped = (n: number, name: string) => entry(n, name, 'builtin', `${PKG}/rigs/${name}/rig.yaml`), agent = (n: number, name: string) => entry(n, name, 'agent', `${PKG}/agents/${name}/agent.yaml`);
const WEB = entry(1, 'web-dev', 'repo', `${REPO}/rig.yaml`, { project: 'website' }), BUGFIX = entry(2, 'bugfix', 'user', '/home/me/.openrig/specs/bugfix/rig.yaml');
const LIST = [WEB, BUGFIX, entry(3, 'ledge', 'ledge', '/home/me/.ledge/rigs/ledge/rig.yaml'), shipped(4, 'code-review'), shipped(5, 'starter'), agent(6, 'implementer'), agent(7, 'independent-reviewer')];
const m = (id: string, o: object = {}) => ({ id, runtime: 'claude-code', model: OPUS, policy: 'builtin:standard', agent: id, ref: `local:agents/${id}`, ...o });
const DETAILS: Record<string, SpecDetail> = {
  [WEB.id]: { entry: WEB, yaml: 'name: web-dev\n', folders: ['/w/website'], pods: [
    // First, so that the member that differs is whole above the caption.
    { id: 'dev', label: 'Développement', members: [m('build', { policy: 'builtin:auto' }), m('review', { runtime: 'codex', model: 'gpt-5.6' })] }, { id: 'orch', label: 'Pilotage', members: [m('lead')] }] },
  [BUGFIX.id]: { entry: BUGFIX, yaml: 'name: bugfix\n', folders: ['/w/website'], pods: [{ id: 'fix', label: 'Correction', members: [m('lead'), m('dev', { policy: 'builtin:auto' })] }] }
};

const node = (logicalId: string, rig: string, model: string, o: object = {}) => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, runtime: 'claude-code', model, sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const team = (name: string, nodes: object[], o: object = {}) => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: null, snapshot: null, nodes, ...o });
/** `web-dev` runs from its spec, its « Codeur » on `model`; `bugfix` only once it is launched. */
const stateOf = (model: string, launched = false): OpenRigState => ({
  installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 4242 }, kernel: { state: 'stopped' }, at: iso(0), receiver: COORDINATOR, coordinator: { state: 'ready', runtime: 'claude-code' },
  rigs: [team('ledge', [node('coord.agent', 'ledge', OPUS)]),
    team('web-dev', [node('orch.lead', 'web-dev', OPUS), node('dev.build', 'web-dev', model), node('dev.review', 'web-dev', 'gpt-5.6', { runtime: 'codex' })], { specPath: WEB.path }),
    ...(launched ? [team('bugfix', [node('fix.lead', 'bugfix', OPUS), node('fix.dev', 'bugfix', SONNET)], { specPath: BUGFIX.path })] : [])]
} as unknown as OpenRigState);
const perm = (logicalId: string, policy: string, rig = 'web-dev'): RigSeatPermission => ({ logicalId, session: `${logicalId.replace('.', '-')}@${rig}`, policySource: 'member_policy', policy: `builtin:${policy}` });
const drawn = (logicalId: string, model: string) => ({ logicalId, pod: 'fix', session: `${logicalId.replace('.', '-')}@bugfix`, runtime: 'claude-code', model, status: 'running', attention: false });
const BUGFIX_MAP: RigGraph = { pods: [{ id: 'fix', label: 'Correction' }], seats: [drawn('fix.lead', OPUS), drawn('fix.dev', SONNET)], links: [{ from: 'fix.lead', to: 'fix.dev', kind: 'delegates_to' }] };
const occupant = (id: string, name: string, seat: string, o: Partial<Session> = {}): Session =>
  session(id, { name, title: name, project: 'website', cwd: '/w/website', state: 'idle', rig: { seat, name: seat.split('@')[1]! }, ...o } as Partial<Session>);
const SESSIONS = [occupant('coord', 'Ledge', COORDINATOR), occupant('lead', 'Pilote', 'orch-lead@web-dev'), occupant('build', 'Codeur', 'dev-build@web-dev', { model: SONNET }), occupant('review', 'Relecteur', 'dev-review@web-dev', { tool: 'codex', model: 'gpt-5.6' })];

const role = (id: string, logicalId: string, description: string): RoleSummary => ({ id: `r-${id}`, name: id, path: `${REPO}/agents/${id}/agent.yaml`, description, source: 'user', importOnly: false, seats: 1, running: 1, skills: [], startupFiles: [],
  seatRefs: [{ rig: 'web-dev', logicalId, session: `${logicalId.replace('.', '-')}@web-dev` }], runtime: 'claude-code' });
const ROLES = [role('lead', 'orch.lead', 'Découpe les demandes et les confie.'), role('build', 'dev.build', 'Écrit le code et ses tests.'), role('review', 'dev.review', 'Relit chaque livraison.')];
const words = (r: RoleSummary) => r.path.replace('agent.yaml', 'guidance/role.md');
const DOES: Record<string, string> = {
  'r-lead': 'Lire chaque demande en entier, puis la découper.\n\n- Confier chaque morceau à un agent.\n- Rendre compte quand tout est fini.',
  'r-build': 'Écrire le code demandé, et le test qui va avec.\n\n- Une tâche à la fois.\n- Lancer les tests avant de rendre.',
  'r-review': 'Relire chaque livraison face à la demande.\n\n- Dire ce qui manque.\n- Ne rien modifier soi-même.'
};
const detailOf = (r: RoleSummary): RoleDetail => ({ ...JSON.parse(JSON.stringify(DEVELOPER).replaceAll(DEVELOPER.role!.absolutePath!, words(r))) as RoleDetail, summary: r, file: { path: r.path, copies: [] }, resources: [], seats: [] }) as RoleDetail;

test('what\'s up: openrig-specs', async ({ page }) => {
  await seedAtelier(page);
  // With Zed, which does not open a folder of WSL, the header has no « Ouvrir dans… » and room for the spec's whole name.
  await page.addInitScript(() => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', 'dark'); localStorage.setItem('ledge.ide.openIn', '"zed"'); } catch { /* ignore */ } });
  await realFonts(page);
  await installCursor(page, { x: 600, y: 300 });
  const extras: NonNullable<Parameters<typeof fakeDaemon>[2]> = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }], openrig: stateOf(SONNET),
    specs: { list: { library: 'ok', searchRepos: true, specs: LIST }, details: DETAILS,
      // The team is there when the launch answers, as OpenRig has it.
      launched: () => { extras.openrig = stateOf(OPUS, true); daemon.push({ type: 'openrig.state', state: extras.openrig }); return {}; } },
    roles: { list: ROLES, details: Object.fromEntries(ROLES.map(r => [r.id, detailOf(r)])), files: { ...FILES, ...Object.fromEntries(ROLES.map(r => [words(r), DOES[r.id]!])) }, openrigVersion: '0.8.3' },
    rigPermissions: { 'web-dev': { seats: [perm('orch.lead', 'standard'), perm('dev.build', 'auto'), perm('dev.review', 'standard')] }, bugfix: { seats: [perm('fix.lead', 'standard', 'bugfix'), perm('fix.dev', 'auto', 'bugfix')] } },
    rigGraphs: { bugfix: BUGFIX_MAP },
    rigAct: () => { extras.openrig = stateOf(OPUS); return { delayMs: 500 }; },
    daemon: { version: LEDGE_VERSION, install: 'npm', systemd: true, openrig: true, openrigAsks: true, openrigBoard: false, openrigRig: true, openrigPolicy: true, openrigSpecs: true, ping: true }
  };
  const daemon = await fakeDaemon(page, SESSIONS, extras);
  await page.goto('/');
  await expect(page.locator('.ide')).toBeVisible({ timeout: 45_000 });
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  await page.getByRole('navigation', { name: 'Sections d’OpenRig' }).getByRole('button', { name: /^Spécifications/ }).click();
  const screen = page.locator('.ide-orp'), names = screen.getByRole('navigation', { name: 'Specs' }), main = screen.locator('.spc-main'), dialog = page.getByRole('dialog');
  const spec = (name: string) => names.getByRole('button', { name: new RegExp(`^${name}`) });
  await spec('web-dev').click();
  // A rig's tab is opened once before the film: the one that ends it then draws its map at once, with no « Lecture… ».
  await main.getByRole('button', { name: 'Lancer…' }).click();
  await dialog.getByRole('button', { name: 'Voir le rig' }).click();
  await expect(page.locator('.ide-rig-head').first()).toBeVisible();
  await page.getByRole('button', { name: /^Fermer .*web-dev/ }).click();
  await expect(main.getByRole('region', { name: 'Codeur' })).toContainText('tourne sur sonnet-5-5');
  await page.evaluate(() => document.fonts.ready);
  const p = new Pointer(page, 1000, 470);
  await p.park();
  await page.waitForTimeout(600);

  // Without it a caption right of the window's middle wraps early, on the room left at its right.
  await page.addStyleTag({ content: '#zz-caption { width: max-content }' });
  const whole = (await screen.boundingBox())!;
  const shot = await shoot(page, 'openrig-specs', { x: whole.x + whole.width - 848, y: whole.y, width: 832, height: 508 }, { crf: 22 });
  const pause = (ms: number) => page.waitForTimeout(ms);

  // 1. The list, by origin.
  await shot.caption('Tes specs, rangées par origine');
  await p.over(spec('web-dev'), 900);
  await pause(300);
  await p.over(spec('code-review'), 900);
  await pause(1000);

  // 2. One spec: who is in the team.
  await shot.caption('Une spec : ses agents, leur modèle, leur accès');
  await p.over(main.getByRole('region', { name: 'Relecteur' }), 900);
  await pause(1900);

  // 3. What an agent is told to do.
  await shot.caption('Rôles : ce que fait chaque agent');
  await p.click(main.getByRole('tab', { name: 'Rôles', exact: true }), 800);
  await p.click(main.getByRole('navigation', { name: 'Rôles de la spec' }).getByRole('button', { name: /^Codeur/ }), 800);
  await expect(main.getByRole('region', { name: 'Codeur' })).toContainText('Écrire le code demandé');
  await pause(2200);

  // 4. A team that no longer runs as its spec says.
  await shot.caption('Codeur n’a plus le modèle de sa spec');
  await p.click(main.getByRole('tab', { name: 'Composition', exact: true }), 800);
  await p.over(main.getByRole('region', { name: 'Codeur' }).getByText('tourne sur sonnet-5-5'), 800);
  await pause(1500);
  await shot.caption('Aligner le remet comme dans la spec');
  await p.click(main.getByRole('button', { name: 'Aligner…' }), 800);
  await expect(dialog).toContainText('Codeur repasse sur opus-5-5');
  await pause(1700);
  await p.click(dialog.getByRole('button', { name: 'Aligner 1 écart' }), 800);
  await expect(dialog).toHaveCount(0);
  await expect(main).not.toContainText('écart avec ce qui tourne');
  expect(daemon.received.filter(x => x.type === 'openrig.act')).toHaveLength(1);
  // Its agent keeps running as it is until then, and the card says so.
  await expect(main.getByRole('region', { name: 'Codeur' })).toContainText('à sa prochaine reprise');
  await p.over(main.getByRole('region', { name: 'Codeur' }).getByText('à sa prochaine reprise'), 700);
  await pause(1500);

  // 5. Launching another one, a model per role.
  await shot.caption('Lancer démarre une équipe depuis sa spec');
  await p.click(spec('bugfix'), 900);
  await p.click(main.getByRole('button', { name: 'Lancer…' }), 900);
  await expect(dialog).toContainText('Lancer bugfix');
  await pause(1300);
  const model = dialog.getByRole('textbox', { name: /fix\.dev$/ }), go = dialog.getByRole('button', { name: /^Lancer/ });
  await p.over(dialog.getByText('Plus d’options'), 700);
  await shot.caption('');
  await p.click(dialog.getByText('Plus d’options'), 100);
  await expect(model).toBeVisible();
  // At the top: the roles and the window's buttons are under it.
  await shot.caption('Tu choisis le modèle de chaque rôle', { top: true });
  await p.click(model, 900);
  await model.press('ControlOrMeta+a');
  await model.pressSequentially('sonnet', { delay: 90 });
  await pause(1800);
  // The caption goes before the window does, and the next one waits for the team's map.
  await p.over(go, 900);
  await shot.caption('');
  await pause(200);
  await p.click(go, 50);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.ide-rig-canvas').getByText('fix.dev')).toBeVisible();
  await expect(page.getByText('n’existe plus').filter({ visible: true })).toHaveCount(0);
  await expect(page.getByText('Lecture…').filter({ visible: true })).toHaveCount(0);
  await shot.caption('L’équipe tourne');
  await pause(2200);
  await shot.stop();
});
