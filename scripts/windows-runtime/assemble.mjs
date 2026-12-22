// Builds the runtime folder Ledge Desktop's Windows installer carries (pins.mjs): a pinned Node, this commit's Ledge
// daemon and CLI with their production dependencies (node-pty's Windows prebuild included), and PortableGit for Claude
// Code's Git Bash. Windows only: it extracts and runs Windows binaries.
// Usage: node scripts/windows-runtime/assemble.mjs <out>   (BUILD_COMMIT and BUILD_RUN stamp the build when set)
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStamp, layout, lockFor, NODE, PORTABLE_GIT, shippedPackage, verifySha256 } from './pins.mjs';
import { checkRuntime } from './check.mjs';

if (process.platform !== 'win32') { console.error('assemble.mjs runs on Windows (it extracts and runs Windows binaries)'); process.exit(2); }
if (!process.argv[2]) { console.error('usage: node scripts/windows-runtime/assemble.mjs <out>'); process.exit(2); }
const out = resolve(process.argv[2]);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const cache = join(dirname(out), '.runtime-cache');
const L = layout(out);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

/** The pinned file, from the cache when its hash matches, else downloaded and checked. */
async function fetchPinned(pin, name) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, name);
  if (existsSync(file)) { try { verifySha256(readFileSync(file), pin.sha256, name); return file; } catch { rmSync(file); } }
  const res = await fetch(pin.url);
  if (!res.ok) throw new Error(`download ${pin.url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  verifySha256(buf, pin.sha256, name);
  writeFileSync(file, buf);
  return file;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(L.core, { recursive: true });

// Node: node.exe alone (Windows' tar reads the zip).
const nodeZip = await fetchPinned(NODE, `node-v${NODE.version}-win-x64.zip`);
const nodeTmp = join(cache, 'node-extract');
rmSync(nodeTmp, { recursive: true, force: true });
mkdirSync(nodeTmp);
run('tar', ['-xf', nodeZip, '-C', nodeTmp]);
cpSync(join(nodeTmp, `node-v${NODE.version}-win-x64`, 'node.exe'), L.node);

// PortableGit: a self-extracting 7-Zip archive.
const gitExe = await fetchPinned(PORTABLE_GIT, `PortableGit-${PORTABLE_GIT.version}-64-bit.7z.exe`);
run(gitExe, ['-y', `-o${L.git}`]);
writeFileSync(L.gitVersion, `${PORTABLE_GIT.version}\n`);

// Ledge: this commit's build and the package's published files, then its production dependencies from npm, exactly as
// the committed lockfile names them (lock.mjs regenerates it): nothing is resolved at build time.
run('pnpm', ['--filter', '@paradow/ledge', 'build'], { cwd: repo, shell: true });
const pkgDir = join(repo, 'packages', 'ledge');
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
mkdirSync(L.ledge, { recursive: true });
for (const f of pkg.files) cpSync(join(pkgDir, f), join(L.ledge, f), { recursive: true });
writeFileSync(join(L.ledge, 'package.json'), JSON.stringify(shippedPackage(pkg), null, 2) + '\n');
const lock = JSON.parse(readFileSync(join(here, 'package-lock.json'), 'utf8'));
writeFileSync(join(L.ledge, 'package-lock.json'), JSON.stringify(lockFor(lock, pkg.version), null, 2) + '\n');
// No package's install script runs: node-pty ships its Windows binaries (conpty included) and loads them from
// prebuilds/, and its script would only fall back to node-gyp.
run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: L.ledge, shell: true });
writeFileSync(L.build, `${buildStamp(pkg.version, process.env.BUILD_COMMIT, process.env.BUILD_RUN)}\n`);

// Self-check with what was just assembled (check.mjs): the CLI, a real ConPTY pane, the xterm modules, Git Bash.
checkRuntime(out, pkg.version);
console.log(`runtime ready in ${out}: Ledge ${readFileSync(L.build, 'utf8').trim()}, Node ${NODE.version}, PortableGit ${PORTABLE_GIT.version}`);
