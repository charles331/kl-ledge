import type { Locator, Page, TestInfo } from '@playwright/test';
import type { DaemonInfo, OpenRigLaunched, OpenRigState, Rig, RigSeatPermission, RoleDetail, RoleSummary, Session, SpecDetail, SpecEntry, SpecList } from '@ledge/protocol';
import { DEVELOPER, FILES } from '../test/openrig-roles-fixture';
import { fakeDaemon, fakeRemote, session, twoProjects, type FakeRoles, type FakeSpecs } from './daemon';
import { test, expect, seedAtelier } from './fixtures';
import { realFonts } from './fonts';
import { ideReady } from './ide';

// OpenRig › Spécifications (#164) drawn in every state of docs/mockups/ledge-openrig-screens-complete.html (`#spec-<state>`) and in those the
// mockup lacks, dark and light, with the mockup's own team. Each state is checked (nothing cut, nothing overflowing, one test per state) and
// its picture goes to the test's output folder, to be read beside the mockup's.
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Europe/Paris', locale: 'fr-FR' });

const NOW = '2026-12-22T14:32:00+01:00', REPO_DIR = '/home/me/Workspace/harness-assistant';
const hex = (n: number) => n.toString(16).padStart(16, '0');
const spec = (n: number, name: string, group: SpecEntry['group'], path: string, o: Partial<SpecEntry> = {}): SpecEntry => ({ id: hex(n), name, group, path, mtime: 1000, ...o });
const mine = (n: number, name: string, o: Partial<SpecEntry> = {}) => spec(n, name, 'user', `/home/me/.openrig/specs/${name}/rig.yaml`, o);
const PKG = '/n/@openrig/cli/daemon/specs';
const shipped = (n: number, name: string) => spec(n, name, 'builtin', `${PKG}/rigs/${name}/rig.yaml`);
const agent = (n: number, name: string) => spec(n, name, 'agent', `${PKG}/agents/${name}/agent.yaml`);
const LEDGE_DEV = spec(1, 'ledge-dev', 'repo', `${REPO_DIR}/openrig/rig.yaml`, { project: 'Ledge' });
const BUGFIX = mine(3, 'bugfix'), QA = mine(4, 'story-qa', { unreadable: { line: 42, message: 'une valeur attendue après « members: ».' } }), REVIEW = shipped(6, 'code-review'), REVIEWER = agent(10, 'independent-reviewer');
const LIST: SpecList = { library: 'ok', searchRepos: true, specs: [LEDGE_DEV, mine(2, 'story-development'), BUGFIX, QA, spec(5, 'ledge', 'ledge', '/home/me/.ledge/rigs/ledge/rig.yaml'),
  REVIEW, shipped(7, 'research'), shipped(8, 'factory'), shipped(9, 'starter'), REVIEWER, agent(11, 'implementer'), agent(12, 'product-designer'), agent(13, 'qa')] };
const m = (id: string, o: object = {}) => ({ id, runtime: 'claude-code', model: 'claude-opus-5-5', policy: 'builtin:standard', agent: id, ref: `local:agents/${id}`, ...o });
const CODEX = { runtime: 'codex', model: 'gpt-5.6', policy: 'builtin:locked' };
const YAML = `version: "0.2"
name: ledge-dev
culture_file: CULTURE.md

pods:
  - id: pilot
    label: Pilotage
    members:
      - id: lead
        agent_ref: "local:agents/lead"
        runtime: claude-code
        model: claude-opus-5-5
        cwd: ".."
  - id: dev
    label: Développement
    members:
      - id: front
        agent_ref: "local:agents/front"
`;
const TEAM: SpecDetail = { entry: LEDGE_DEV, yaml: YAML, folders: [REPO_DIR], pods: [
  { id: 'pilot', label: 'Pilotage', members: [m('lead')] }, { id: 'dev', label: 'Développement', members: [m('front', { policy: 'builtin:auto' }), m('back', { policy: 'builtin:auto' })] },
  { id: 'design', label: 'UX/UI et relecture', members: [m('ux'), m('codex', CODEX)] }] };
const DETAILS: Record<string, SpecDetail> = {
  [LEDGE_DEV.id]: TEAM,
  [BUGFIX.id]: { entry: BUGFIX, yaml: 'name: bugfix\n', folders: [], pods: [{ id: 'fix', label: 'correction', members: [m('lead'), m('dev', { model: 'claude-sonnet-5-5', policy: 'builtin:auto' })] }] },
  [REVIEW.id]: { entry: REVIEW, yaml: 'name: code-review\n', folders: [], pods: [{ id: 'review', label: 'relecture', members: [m('lead', { model: undefined }), m('peer', { ...CODEX, model: undefined })] }] },
  [QA.id]: { entry: QA, yaml: `${Array.from({ length: 39 }, (_, i) => `# ${i + 1}`).join('\n')}\n    - id: qa\n      label: QA\n      members:\n    edges: []\n`, folders: [], pods: [] }
};
const node = (logicalId: string, o: object = {}) => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev`, runtime: 'claude-code', model: 'claude-opus-5-5', sessionStatus: 'running', lifecycleState: 'running', activity: 'idle', stopped: false, work: 0, ...o });
const NODES = [node('pilot.lead'), node('dev.front'), node('dev.back', { model: 'claude-sonnet-5-5' }), node('design.ux'), node('design.codex', { runtime: 'codex', model: 'gpt-5.6' })];
const rig = (name: string, nodes: ReturnType<typeof node>[], o: object = {}) => ({ id: name, name, status: 'running', lifecycleState: 'running', seats: nodes.length, running: nodes.length, attention: 0, uptime: '2h', snapshot: null, nodes, ...o }) as unknown as Rig;
const RIGS = [rig('ledge', [node('coord.agent', { session: 'coord-agent@ledge' })]), rig('ledge-dev', NODES, { specPath: LEDGE_DEV.path }), rig('story-development', [node('dev.qa', { session: 'dev-qa@story-development' })], { specPath: '/home/me/.openrig/specs/story-development/rig.yaml' })];
const STATE = { installed: true, version: '0.8.3', daemon: { state: 'running', port: 7433, pid: 567056, startedAt: '2026-12-22T12:28:00+01:00' }, kernel: { state: 'stopped' }, at: NOW,
  receiver: 'coord-agent@ledge', coordinator: { state: 'ready', runtime: 'claude-code', model: 'opus-5-5' }, rigs: RIGS } as unknown as OpenRigState;
const STOPPED = { ...STATE, daemon: { state: 'stopped' }, coordinator: undefined, rigs: [] } as unknown as OpenRigState;
const withTeam = (o: object, nodes = NODES) => ({ ...STATE, rigs: [RIGS[0], rig('ledge-dev', nodes, { specPath: LEDGE_DEV.path, ...o })] }) as unknown as OpenRigState;
const perm = (logicalId: string, policy: string): RigSeatPermission => ({ logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev`, policySource: 'member_policy', policy: `builtin:${policy}` });
const PERMS = [perm('pilot.lead', 'standard'), perm('dev.front', 'auto'), perm('dev.back', 'auto'), perm('design.ux', 'standard'), perm('design.codex', 'standard')];
const seat = (id: string, name: string, address: string): Session => session(id, { name, rig: { seat: address, name: address.split('@')[1]! } } as Partial<Session>);
const SESSIONS = [seat('coord', 'Ledge', 'coord-agent@ledge'), seat('lead', 'Lead', 'pilot-lead@ledge-dev'), seat('front', 'Dev front', 'dev-front@ledge-dev'), seat('back', 'Dev back', 'dev-back@ledge-dev'),
  seat('ux', 'UX/UI', 'design-ux@ledge-dev'), seat('codex', 'Relecteur', 'design-codex@ledge-dev')];

/** The roles of the machine: each member's, and the agents OpenRig ships. */
const role = (id: string, name: string, path: string, description: string, o: Partial<RoleSummary> = {}): RoleSummary =>
  ({ id, name, path, description, source: 'user', importOnly: false, seats: 0, running: 0, skills: [], startupFiles: [], seatRefs: [], runtime: 'claude-code', ...o });
const member = (id: string, logicalId: string, description: string) => role(`r-${id}`, `ledge-${id}`, `${REPO_DIR}/openrig/agents/${id}/agent.yaml`, description, { seats: 1, running: 1, seatRefs: [{ rig: 'ledge-dev', logicalId, session: `${logicalId.replace('.', '-')}@ledge-dev` }] });
const library = (id: string, description: string, o: Partial<RoleSummary> = {}) => role(`b-${id}`, id, `${PKG}/agents/${id}/agent.yaml`, description, { source: 'builtin', ...o });
const COORD = role('coord', 'ledge-coordinator', '/home/me/.ledge/rigs/ledge/agents/coordinator/agent.yaml', 'Reçoit les demandes et les confie aux équipes.', { seatRefs: [{ rig: 'ledge', logicalId: 'coord.agent', session: 'coord-agent@ledge' }] });
const ROLES = [member('lead', 'pilot.lead', 'Reçoit les demandes, les découpe, les confie et rend compte.'), member('front', 'dev.front', 'Applications et composants.'), member('back', 'dev.back', 'Daemon, protocole et relais.'),
  member('ux', 'design.ux', 'Maquettes avant tout écran.'), member('codex', 'design.codex', 'Relit chaque livraison.'),
  library('independent-reviewer', 'Relit chaque livraison face à la demande et à la maquette. Ne modifie rien.', { startupFiles: ['role.md', 'startup/context.md'], seatRefs: [{ rig: 'ledge-dev', logicalId: 'design.codex' }, { rig: 'story-development', logicalId: 'dev.qa' }] }),
  library('implementer', 'Écrit le code.'), library('product-designer', 'Dessine les écrans.'), library('qa', 'Vérifie par l’effet.')];
const roleFiles = (r: RoleSummary) => `${r.path.replace(/agent\.yaml$/, '')}guidance/role.md`;
const detailOf = (r: RoleSummary): RoleDetail => ({ ...JSON.parse(JSON.stringify(DEVELOPER).replaceAll(DEVELOPER.role!.absolutePath!, roleFiles(r))) as RoleDetail, summary: r, file: { path: r.path, copies: [] },
  resources: r.id === 'b-independent-reviewer' ? [{ category: 'skill', id: 'review-protocol', path: 'skills/review-protocol', origin: { kind: 'here', key: 'resources.skills[0]' } }] : [],
  seats: r.id === 'r-front' ? DEVELOPER.seats.slice(0, 1) : [] }) as RoleDetail;
const TEXT = '# Ce qu’il fait\n\nLire chaque demande en entier. Confier chaque morceau à un siège nommé. Attendre ta validation avant un écran.\n\n- Une demande, un siège.\n- Un écran, une maquette.';
const roles = (list: RoleSummary[] = ROLES): FakeRoles => ({ list, details: Object.fromEntries(list.map(r => [r.id, detailOf(r)])), files: { ...FILES, ...Object.fromEntries(list.map(r => [roleFiles(r), TEXT])) }, openrigVersion: '0.8.3' });

const DAEMON = { version: '0.85.0', install: 'npm' as const, systemd: true, openrig: true, openrigAsks: true, openrigBoard: false, openrigRig: true, openrigPolicy: true, openrigSpecs: true, ping: true };
type Theme = 'dark' | 'light';
type Specs = NonNullable<FakeSpecs['specs']>;
interface Scene { state?: OpenRigState; specs?: Partial<Specs>; daemon?: Partial<DaemonInfo>; roles?: FakeRoles; perms?: RigSeatPermission[] | null; act?: 'hold'; pc?: { state?: OpenRigState; daemon?: Partial<DaemonInfo>; specs?: Partial<Specs> } }
const orp = (page: Page) => page.locator('.ide-orp');
const menu = (page: Page) => page.locator('.ide-orp-side');
const names = (page: Page) => orp(page).getByRole('navigation', { name: 'Specs' });
const pick = (page: Page, name: string) => names(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const press = (page: Page, name: string | RegExp) => orp(page).getByRole('button', { name }).first().click();
const tab = (page: Page, name: string) => orp(page).getByRole('tab', { name, exact: true }).click();
const dialog = (page: Page) => page.getByRole('dialog');
const main = (page: Page) => orp(page).locator('.spc-main');
const fresh = (o: Partial<Specs> = {}): Specs => ({ list: structuredClone(LIST), details: structuredClone(DETAILS), ...o });

async function open(page: Page, theme: Theme, o: Scene = {}) {
  await page.clock.setFixedTime(new Date(NOW));
  await seedAtelier(page);
  await page.addInitScript(t => { try { localStorage.setItem('desktop.lang', 'fr'); localStorage.setItem('desktop.theme', t); } catch { /* ignore */ } }, theme);
  await realFonts(page);
  const extras: NonNullable<Parameters<typeof fakeDaemon>[2]> = {
    projects: twoProjects, machines: [{ id: 'local', label: 'Laptop' }, { id: 'pc', label: 'PC du bureau', ssh: 'pc' }] as never, openrig: o.state ?? STATE, daemon: { ...DAEMON, ...o.daemon } as DaemonInfo,
    ...(o.perms === null ? {} : { rigPermissions: { 'ledge-dev': { seats: o.perms ?? PERMS } } }), roles: o.roles ?? roles(), specs: fresh(o.specs), ...(o.act ? { rigAct: () => 'hold' as const } : {})
  };
  const daemon = await fakeDaemon(page, SESSIONS, extras);
  const pc = await fakeRemote(page, 'pc', [], { openrig: o.pc?.state ?? STATE, daemon: { ...DAEMON, ...o.pc?.daemon } as DaemonInfo, roles: roles(), specs: fresh(o.pc?.specs) });
  if (!o.pc) pc.close();
  await page.goto('/');
  await ideReady(page);
  await page.getByRole('navigation', { name: 'Barre d’activité' }).getByRole('button', { name: 'Rigs OpenRig' }).click();
  // The machine is chosen in « Infrastructure ».
  if (o.pc) { await menu(page).getByRole('button', { name: /^Infrastructure/ }).click(); await orp(page).getByRole('combobox').selectOption('pc'); }
  await menu(page).getByRole('button', { name: /^Spécifications/ }).click();
  await expect(orp(page).locator('.s-specs')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { extras, pc, daemon, specs: extras.specs! };
}

/** Nothing overflows sideways, no pill or button is cut, nothing leaves its card. */
async function clean(page: Page) {
  const wrong = await page.evaluate(() => {
    const out: string[] = [];
    const wide = (e: Element) => e.scrollWidth - e.clientWidth > 1;
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    for (const e of document.querySelectorAll('.ide-orp, .ide-orp-main, .s-specs, .spc, .spc-side, .spc-list, .spc-main, .spc-body, .spc-head, .spc-pod, .inf-card, .inf-bar, .inf-dialog, .modal, .ide-orp-side')) if (wide(e)) out.push(`overflows: ${e.className}`);
    for (const e of document.querySelectorAll('.ide-orp button:not(.spc-item), .modal button, .ide-orp-side button')) if (wide(e)) out.push(`cut: ${e.textContent}`);
    for (const c of document.querySelectorAll('.inf-card, .inf-bar, .spc-head, .modal')) {
      const box = c.getBoundingClientRect();
      for (const e of c.querySelectorAll('button, .inf-pill, dd, p, h3, h4, small, input, select')) { const r = e.getBoundingClientRect(); if (r.width > 1 && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`leaves its card: ${e.textContent || e.tagName}`); }
    }
    return out;
  });
  expect.soft(wrong).toEqual([]);
}
const shooter = (page: Page, info: TestInfo, theme: Theme) => async (name: string, where: Locator | Page = orp(page)) => {
  await clean(page);
  await where.screenshot({ path: info.outputPath(`${name}-${theme}.png`), animations: 'disabled' });
};
const planned = (o: { errors?: string[]; warnings?: string[] }): Partial<OpenRigLaunched> => {
  const errors = o.errors ?? [], warnings = o.warnings ?? [], status = errors.length ? 'blocked' : 'planned';
  return { ok: !errors.length, ...(errors.length ? { error: 'plan_blocked' } : {}), check: { status, errors, warnings } as OpenRigLaunched['check'],
    output: JSON.stringify({ status, stages: [{ stage: 'resolve_spec', status: 'ok' }, { stage: 'preflight', status: errors.length ? 'failed' : 'ok' }], errors, warnings }) } as Partial<OpenRigLaunched>;
};
const NOTE = 'écrit CLAUDE.local.md dans le dépôt, ignoré par git';

for (const theme of ['dark', 'light'] as const) {
  test(`composition, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await expect(main(page)).toContainText('2 écarts avec ce qui tourne. Dev back a un autre modèle ; Relecteur a un accès plus large.');
    await expect(main(page).getByRole('region', { name: 'Dev back' })).toContainText('tourne sur sonnet-5-5');
    await expect(menu(page).getByRole('button', { name: /^Spécifications$/ })).toHaveAttribute('aria-current', 'page');
    await shot('composition'); await shot('composition-window', page);
    await shot('zoom-list', names(page)); await shot('zoom-head', main(page).locator('.spc-head')); await shot('zoom-pod', main(page).locator('.spc-pod').nth(1));
  });

  test(`aligner, ${theme}`, async ({ page }, info) => {
    const { daemon } = await open(page, theme);
    const shot = shooter(page, info, theme);
    await press(page, 'Aligner…');
    await expect(dialog(page).getByRole('checkbox', { name: /Dev back/ })).toBeChecked();
    await expect(dialog(page).getByRole('checkbox', { name: /Relecteur/ })).not.toBeChecked();
    await shot('aligner', page); await shot('zoom-aligner', dialog(page));
    await dialog(page).getByRole('button', { name: 'Aligner 1 écart' }).click();
    await expect.poll(() => daemon.received.filter(x => x.type === 'openrig.act').map(x => (x as { action: object }).action)).toEqual([expect.objectContaining({ model: 'claude-opus-5-5' })]);
  });

  test(`livrée, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await pick(page, 'code-review');
    await expect(main(page)).toContainText('livrée avec OpenRig · lecture seule');
    await expect(main(page).getByRole('button', { name: /^Ouvrir dans/ })).toHaveCount(0);
    await shot('livree');
  });

  test(`yaml, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    await tab(page, 'YAML');
    await expect(main(page)).toContainText('culture_file: CULTURE.md');
    await shooter(page, info, theme)('yaml');
  });

  test(`rôles, their page and an unsaved role.md, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { roles: roles([...ROLES, COORD]) });
    const shot = shooter(page, info, theme);
    await tab(page, 'Rôles');
    await expect(main(page).getByRole('region', { name: 'Lead' })).toContainText('Lire chaque demande en entier.');
    await shot('roles'); await shot('zoom-roles', main(page).locator('.spc-body'));
    await orp(page).getByRole('navigation', { name: 'Rôles de la spec' }).getByRole('button', { name: /^Dev front/ }).click();
    await press(page, 'Paramètres');
    await expect(orp(page).getByRole('tab', { name: 'Paramètres' })).toHaveAttribute('aria-selected', 'true');
    await shot('role-parametres');
    for (const name of [/^Rôle(?!s)/, /^Contexte/, /^YAML source/]) {
      await orp(page).locator('.spc-body').getByRole('tab', { name }).click();
      await shot(`role-${name.source.replace(/\W/g, '').slice(0, 5)}`);
    }
    await press(page, 'Retour');
    await pick(page, 'ledge-coordinator');
    await press(page, 'Ouvrir la page du rôle');
    await press(page, 'Modifier');
    await orp(page).locator('textarea').fill('# Ledge\n\nUne ligne de plus.');
    await shot('role-modifier');
    await pick(page, 'bugfix');
    await expect(dialog(page)).toContainText('Modifications non enregistrées');
    await shot('role-non-enregistre', page);
    await dialog(page).getByRole('button', { name: 'Annuler' }).click();
    await expect(orp(page).locator('textarea')).toHaveValue(/Une ligne de plus/);
  });

  test(`agent, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await pick(page, 'independent-reviewer');
    await expect(main(page)).toContainText('skills/review-protocol');
    await expect(main(page).getByRole('button', { name: /story-development/ })).toContainText('dev.qa');
    await shot('agent');
    await main(page).getByRole('button', { name: /^ledge-dev/ }).click();
    await expect(main(page).getByRole('tab', { name: 'Composition' })).toHaveAttribute('aria-selected', 'true');
  });

  test(`vérifier, ${theme}`, async ({ page }, info) => {
    const { daemon } = await open(page, theme, { specs: { launched: () => planned({ warnings: [NOTE] }) } });
    const shot = shooter(page, info, theme);
    await tab(page, 'Vérifier');
    await shot('verifier-avant');
    await press(page, /érifier$/);
    await expect(main(page)).toContainText('Prête à lancer. Vérifiée à 14:32.');
    await shot('verifier');
    // Its file and its date, never its path.
    expect(daemon.received.filter(x => x.type === 'openrig.launch').map(x => (x as { launch: object }).launch)).toEqual([expect.objectContaining({ specId: LEDGE_DEV.id, mtime: 1000, plan: true })]);
  });

  test(`refusé, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { specs: { launched: () => planned({ errors: ['Relecteur : Codex n’est pas connecté sur cette machine', 'Dev back : le fichier guidance/scope-back.md est introuvable'], warnings: [NOTE] }) } });
    await tab(page, 'Vérifier');
    await press(page, /érifier$/);
    await expect(main(page)).toContainText('OpenRig refuse cette spec. 2 erreurs.');
    await expect(main(page).getByRole('button', { name: 'Lancer…' })).toBeDisabled();
    await shooter(page, info, theme)('refuse');
  });

  test(`illisible, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    await pick(page, 'story-qa');
    await expect(main(page)).toContainText('Ligne 42 : une valeur attendue');
    await shooter(page, info, theme)('illisible');
  });

  test(`dupliquer, ${theme}`, async ({ page }, info) => {
    const { specs } = await open(page, theme);
    const shot = shooter(page, info, theme);
    await pick(page, 'code-review');
    await press(page, 'Dupliquer…');
    await dialog(page).getByLabel('Nom').fill('bugfix');
    await expect(dialog(page)).toContainText('Ce nom est déjà pris.');
    await shot('zoom-dupliquer-pris', dialog(page));
    await dialog(page).getByLabel('Nom').fill('code-review-ledge');
    await shot('dupliquer', page); await shot('zoom-dupliquer', dialog(page));
    specs.depends = ['/n/@openrig/cli/daemon/specs/agents/independent-reviewer'];
    await dialog(page).getByRole('button', { name: 'Dupliquer', exact: true }).click();
    await expect(dialog(page)).toContainText('Elle dépend encore de ces chemins');
    await shot('zoom-dupliquer-depend', dialog(page));
    await page.keyboard.press('Escape');
    await expect(names(page).getByRole('button', { name: /^code-review-ledge/ })).toHaveAttribute('aria-current', 'true');
    await shot('dupliquer-fait');
  });

  test(`nouvelle, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await press(page, '+ Nouvelle');
    await dialog(page).getByLabel('Nom').fill('relecture-mr');
    await shot('nouvelle', page); await shot('zoom-nouvelle', dialog(page));
    await dialog(page).getByRole('radio', { name: /petite équipe/ }).check();
    await shot('zoom-nouvelle-petite', dialog(page));
    await dialog(page).getByRole('radio', { name: /Décrire l’équipe/ }).check();
    await shot('zoom-nouvelle-ledge', dialog(page));
  });

  test(`lancer, ${theme}`, async ({ page }, info) => {
    const { daemon } = await open(page, theme);
    const shot = shooter(page, info, theme);
    await press(page, 'Lancer…');
    await expect(dialog(page)).toContainText('ledge-dev tourne déjà sur Laptop.');
    await shot('lancer', page); await shot('zoom-lancer', dialog(page));
    await dialog(page).getByText('Plus d’options').click();
    await shot('zoom-lancer-options', dialog(page));
    await page.keyboard.press('Escape');
    expect(daemon.received.filter(x => x.type === 'openrig.launch')).toEqual([]);
  });

  test(`lancer a stopped team, and one without a rig, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { state: withTeam({ status: 'stopped', lifecycleState: 'stopped', running: 0 }, NODES.map(n => ({ ...n, stopped: true, sessionStatus: 'stopped', lifecycleState: 'stopped' }))) });
    const shot = shooter(page, info, theme);
    await press(page, 'Lancer…');
    await expect(dialog(page)).toContainText('arrêtée');
    await shot('zoom-lancer-arretee', dialog(page));
    await page.keyboard.press('Escape');
    await pick(page, 'bugfix');
    await press(page, 'Lancer…');
    await shot('zoom-lancer-neuve', dialog(page));
  });

  test(`retirer, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await pick(page, 'bugfix');
    await expect(main(page)).toContainText('sonnet-5-5');
    await main(page).locator('[aria-haspopup=menu]').click();
    await shot('retirer-menu');
    await page.getByRole('menuitem', { name: 'Retirer…' }).click();
    await expect(dialog(page)).toContainText('Aucun rig ne tourne avec elle.');
    await shot('retirer', page); await shot('zoom-retirer', dialog(page));
    await dialog(page).getByRole('button', { name: 'Retirer', exact: true }).click();
    await expect(names(page).getByRole('button', { name: /^bugfix/ })).toHaveCount(0);
    await shot('retirer-fait', page);
  });

  test(`arrêté, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { state: STOPPED, perms: null, roles: roles([]), specs: { list: { ...structuredClone(LIST), library: 'stopped', specs: [LEDGE_DEV] } } });
    await expect(main(page)).toContainText('OpenRig est arrêté : on ne sait pas si ce rig tourne, et rien ne peut être lancé.');
    await expect(main(page).getByRole('button', { name: 'Lancer…' })).toBeDisabled();
    await expect(names(page)).toContainText('illisible tant qu’il est arrêté');
    await shooter(page, info, theme)('arrete');
  });

  test(`other gaps: a seat missing, one too many, an unknown file, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme, { state: withTeam({}, [...NODES.filter(n => n.logicalId !== 'design.ux'), node('dev.front-2')]) });
    const shot = shooter(page, info, theme);
    await expect(main(page)).toContainText('4 écarts');
    await shot('ecarts');
    await press(page, 'Aligner…');
    await shot('zoom-aligner-sieges', dialog(page));
    await page.keyboard.press('Escape');
    extras.openrig = withTeam({ specPath: undefined });
    await page.reload();
    await menu(page).getByRole('button', { name: /^Spécifications/ }).click();
    await expect(main(page)).toContainText('Ledge ne sait pas de quel fichier vient l’équipe');
    await shot('origine-inconnue');
    await press(page, 'Aligner…');
    await shot('zoom-aligner-origine', dialog(page));
  });

  test(`a machine gone offline, ${theme}`, async ({ page }, info) => {
    const { pc } = await open(page, theme, { pc: {} });
    const shot = shooter(page, info, theme);
    await expect(names(page)).toContainText('code-review');
    pc.close();
    await expect(orp(page)).toContainText('PC du bureau est hors ligne.');
    await shot('hors-ligne');
  });

  test(`an older Ledge keeps its roles, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { pc: { daemon: { openrigSpecs: false } } });
    await expect(orp(page)).toContainText('Mets-le à jour pour les voir.');
    await expect(orp(page).getByRole('listbox', { name: 'Rôles de la machine' })).toBeVisible();
    await shooter(page, info, theme)('ancien');
  });

  test(`a Windows machine, which has no OpenRig, ${theme}`, async ({ page }, info) => {
    await open(page, theme, { pc: { daemon: { platform: 'win32' } } });
    await expect(orp(page).locator('.s-specs')).toContainText('OpenRig n’est pas installé sur PC du bureau');
    await expect(orp(page).locator('.s-specs').getByRole('button')).toHaveCount(0);
    await shooter(page, info, theme)('windows');
  });

  test(`a failed list, an empty one, a loading one, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme, { specs: { list: { error: 'failed' } } });
    const shot = shooter(page, info, theme);
    await expect(orp(page)).toContainText('Ledge n’a pas pu lire les specs de Laptop.');
    await shot('echec');
    const again = async (specs: Partial<Specs>) => { extras.specs = fresh(specs); await page.reload(); await menu(page).getByRole('button', { name: /^Spécifications/ }).click(); };
    extras.roles = roles([]);
    await again({ list: { library: 'ok', searchRepos: true, specs: [] } });
    await expect(orp(page)).toContainText('Aucune spec sur cette machine');
    await shot('vide');
    await again({ holds: ['list'] });
    await expect(orp(page)).toContainText('Lecture des specs…');
    await shot('lecture');
  });

  test(`a narrow group in a split window, its dialog over the whole window, ${theme}`, async ({ page }, info) => {
    await open(page, theme);
    const shot = shooter(page, info, theme);
    await page.getByRole('button', { name: /Ctrl\+\\/ }).first().click();
    await expect(page.locator('.dv-groupview')).toHaveCount(2);
    await expect.poll(async () => (await orp(page).boundingBox())!.width).toBeLessThan(640);
    await expect(main(page)).toContainText('2 écarts');
    expect((await main(page).getByRole('heading', { level: 3 }).boundingBox())!.width).toBeGreaterThan(60);
    const pane = (await main(page).boundingBox())!, launch = (await main(page).getByRole('button', { name: 'Lancer…' }).boundingBox())!;
    expect(launch.x + launch.width).toBeLessThan(pane.x + pane.width - 8);
    await shot('etroit', page);
    await main(page).getByRole('region', { name: 'Relecteur' }).scrollIntoViewIfNeeded();
    await shot('etroit-suite', page);
    for (const [name, file] of [['Rôles', 'roles'], ['Vérifier', 'verifier']] as const) { await tab(page, name); await shot(`etroit-${file}`, page); }
    await pick(page, 'bugfix');
    await main(page).locator('[aria-haspopup=menu]').click();
    await expect(page.getByRole('menuitem', { name: 'Retirer…' })).toBeInViewport({ ratio: 1 });
    await shot('etroit-menu', page);
    await page.keyboard.press('Escape');
    await press(page, 'Lancer…');
    expect((await page.locator('.modal-backdrop').boundingBox())!).toEqual({ x: 0, y: 0, width: 1440, height: 900 });
    await shot('etroit-lancer', page);
  });

  test(`hover, every filled button, ${theme}`, async ({ page }, info) => {
    const { extras } = await open(page, theme);
    const shot = shooter(page, info, theme);
    /** The text's contrast with what is painted behind it, under the mouse. */
    const readable = async (button: Locator, name: string) => {
      await button.hover();
      // Read once its colours are at rest: a dialog's button fades to them.
      const ratio = await button.evaluate(async el => {
        await Promise.all(el.getAnimations().map(x => x.finished));
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const layers: string[] = [];
        for (let e: Element | null = el; e; e = e.parentElement) layers.unshift(getComputedStyle(e).backgroundColor);
        const light = () => { const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map(v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
        for (const l of layers) { c.fillStyle = l; c.fillRect(0, 0, 1, 1); }
        const back = light();
        c.fillStyle = getComputedStyle(el).color; c.fillRect(0, 0, 1, 1);
        const ink = light();
        return (Math.max(back, ink) + 0.05) / (Math.min(back, ink) + 0.05);
      });
      expect.soft(ratio, name).toBeGreaterThan(4.5);
    };
    const inPage = (name: string | RegExp) => orp(page).getByRole('button', { name }).first();
    for (const name of ['+ Nouvelle', 'Dupliquer…', 'Ouvrir dans Cursor', 'Lancer…', 'Aligner…']) await readable(inPage(name), name);
    await inPage('Lancer…').hover();
    await shot('hover-lancer', main(page).locator('.spc-head'));
    await press(page, 'Aligner…');
    await readable(dialog(page).getByRole('button', { name: 'Aligner 1 écart' }), 'aligner');
    await page.keyboard.press('Escape');
    await pick(page, 'story-qa');
    await readable(inPage('Ouvrir dans Cursor'), 'ouvrir, illisible');
    extras.openrig = STOPPED;
    await page.reload();
    await menu(page).getByRole('button', { name: /^Spécifications/ }).click();
    await readable(inPage('Démarrer OpenRig'), 'démarrer');
  });

  test(`Réglages › OpenRig, ${theme}`, async ({ page }, info) => {
    const { daemon } = await open(page, theme);
    const shot = shooter(page, info, theme);
    await menu(page).getByRole('button', { name: 'Réglages OpenRig' }).click();
    const search = page.getByRole('checkbox', { name: /openrig\/\*\.yaml/ });
    await expect(search).toBeChecked();
    await shot('reglages', page.locator('.set-openrig'));
    await search.click();
    await expect(search).not.toBeChecked();
    expect(daemon.received.filter(x => x.type === 'openrig.specSearch')).toEqual([expect.objectContaining({ on: false })]);
  });
}
