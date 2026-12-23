import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { coordinatorAssets, installCoordinator, ROLE_PATH } from '../src/daemon/openrigCoordinator.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'ledge-coord-'));

describe('installCoordinator', () => {
  it('renders runtime, model and cwd into ~/.ledge/rigs/ledge/rig.yaml', async () => {
    const rigsDir = tmp();
    const path = await installCoordinator({ rigsDir, runtime: 'codex', model: 'gpt-5.5', cwd: '/w' });
    expect(path).toBe(join(rigsDir, 'ledge', 'rig.yaml'));
    const spec = readFileSync(path, 'utf8');
    expect(spec).toContain('runtime: codex');
    expect(spec).toContain('model: "gpt-5.5"');
    expect(spec).toContain('cwd: "/w"');
    expect(spec).not.toContain('{{');
    const member = parse(spec).pods[0].members[0];
    expect(member).toMatchObject({ id: 'agent', runtime: 'codex', model: 'gpt-5.5', cwd: '/w', agent_ref: 'local:agents/coordinator' });
    expect(existsSync(join(rigsDir, 'ledge', 'agents', 'coordinator', 'agent.yaml'))).toBe(true);
    expect(existsSync(join(rigsDir, 'ledge', ROLE_PATH))).toBe(true);
  });

  it('a model YAML would read as another type stays a string', async () => {
    for (const model of ['1.5', 'true', 'null']) {
      const spec = readFileSync(await installCoordinator({ rigsDir: tmp(), runtime: 'codex', model, cwd: '/w' }), 'utf8');
      expect(parse(spec).pods[0].members[0].model).toBe(model);
    }
  });

  it('without a model, the spec has no model line', async () => {
    const path = await installCoordinator({ rigsDir: tmp(), runtime: 'claude-code', cwd: '/w' });
    const spec = readFileSync(path, 'utf8');
    expect(spec).not.toMatch(/^\s*model:/m);
    expect(spec).not.toContain('{{');
    expect(parse(spec).pods[0].members[0]).not.toHaveProperty('model');
  });

  it('a fresh role.md asks the coordinator to claim a request first, and to block it on the team\'s row when it hands it on', async () => {
    const rigsDir = tmp();
    await installCoordinator({ rigsDir, runtime: 'codex', cwd: '/w' });
    const role = readFileSync(join(rigsDir, 'ledge', ROLE_PATH), 'utf8');
    expect(role).toContain('ta première commande est `rig queue claim <id>`');
    expect(role).toContain('--state blocked --blocked-on <ligne>');
  });

  it('a role.md the owner edited is kept on a second install', async () => {
    const rigsDir = tmp();
    await installCoordinator({ rigsDir, runtime: 'codex', cwd: '/w' });
    const role = join(rigsDir, 'ledge', ROLE_PATH);
    const agent = join(rigsDir, 'ledge', 'agents', 'coordinator', 'agent.yaml');
    writeFileSync(role, 'mon rôle');
    writeFileSync(agent, 'stale');
    await installCoordinator({ rigsDir, runtime: 'codex', cwd: '/w' });
    expect(readFileSync(role, 'utf8')).toBe('mon rôle');
    expect(readFileSync(agent, 'utf8')).not.toBe('stale');
  });

  it('the assets ship in the npm package', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { files: string[] };
    expect(pkg.files).toContain('assets/openrig');
    const dir = coordinatorAssets();
    for (const f of ['rig.yaml', 'agents/coordinator/agent.yaml', 'agents/coordinator/guidance/role.md']) expect(existsSync(join(dir, f))).toBe(true);
  });

  it('the role separates the seat from the person and the agent spec is self-contained', () => {
    const dir = coordinatorAssets();
    const role = readFileSync(join(dir, 'agents/coordinator/guidance/role.md'), 'utf8');
    expect(role).toContain('coord-agent@ledge');
    expect(role).toContain('ledge@external');
    expect(readFileSync(join(dir, 'agents/coordinator/agent.yaml'), 'utf8')).not.toMatch(/imports|shared:|local:\.\./);
  });
});
