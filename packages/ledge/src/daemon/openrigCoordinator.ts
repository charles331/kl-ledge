// The coordinator seat `coord-agent@ledge`: its spec ships with Ledge (assets/openrig/coordinator) and is installed into
// `<rigsDir>/ledge/` (`~/.ledge/rigs/ledge`), where `rig up <rigsDir>/ledge/rig.yaml` starts it.
import * as nodeFs from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COORDINATOR_RIG, type Runtime } from '@ledge/protocol';

/** The role, relative to `<rigsDir>/ledge/`. The owner may edit it: an install never overwrites it. */
export const ROLE_PATH = 'agents/coordinator/guidance/role.md';
const AGENT_DIR = 'agents/coordinator';

/** The shipped spec folder: `assets/openrig/coordinator/` at the package root, two levels above `dist/cli` and `src/daemon`. */
export function coordinatorAssets(): string {
  return fileURLToPath(new URL('../../assets/openrig/coordinator/', import.meta.url));
}

/** Copies the agent folder (keeping an existing role.md), then renders rig.yaml last: a half-written install never has a spec pointing at a missing agent. */
export async function installCoordinator(o: { rigsDir: string; runtime: Runtime; model?: string; cwd: string; fs?: typeof nodeFs }): Promise<string> {
  const fs = o.fs ?? nodeFs;
  const src = coordinatorAssets();
  const dest = join(o.rigsDir, COORDINATOR_RIG);
  for (const rel of [`${AGENT_DIR}/agent.yaml`, ROLE_PATH]) {
    const target = join(dest, rel);
    if (rel === ROLE_PATH && await fs.access(target).then(() => true, () => false)) continue;
    await fs.mkdir(dirname(target), { recursive: true });
    await fs.writeFile(target, await fs.readFile(join(src, rel), 'utf8'));
  }
  const spec = (await fs.readFile(join(src, 'rig.yaml'), 'utf8'))
    .replace('{{runtime}}', () => o.runtime)
    // A YAML double-quoted scalar (JSON's escaping is valid there): `1.5`, `true` or `null` stay strings.
    .replace('{{modelLine}}', () => (o.model ? `model: ${JSON.stringify(o.model)}\n        ` : ''))
    .replace('{{cwd}}', () => o.cwd.replace(/\\/g, '\\\\').replace(/"/g, '\\"'));
  const path = join(dest, 'rig.yaml');
  await fs.writeFile(path, spec);
  return path;
}
