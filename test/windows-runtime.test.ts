import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NODE, PORTABLE_GIT, WINDOWS_MODULES, buildStamp, layout, lockFor, shippedPackage, verifySha256 } from '../scripts/windows-runtime/pins.mjs';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');
const ledgePkg = () => JSON.parse(read('packages/ledge/package.json'));

describe('the Windows runtime the installer carries', () => {
  it('pins each download to an https URL of its publisher and a SHA-256', () => {
    expect(NODE.url).toBe(`https://nodejs.org/dist/v${NODE.version}/node-v${NODE.version}-win-x64.zip`);
    expect(PORTABLE_GIT.url).toMatch(/^https:\/\/github\.com\/git-for-windows\/git\/releases\/download\/v[\d.]+windows\.\d+\/PortableGit-[\d.]+-64-bit\.7z\.exe$/);
    expect(PORTABLE_GIT.url).toContain(`/v${PORTABLE_GIT.version}/`);
    for (const p of [NODE, PORTABLE_GIT]) expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('runs on the Node major the repository builds with', () => {
    expect(NODE.version.split('.')[0]).toBe('24');
  });

  it('ships the Windows modules at the versions the package tests with, without scripts or dev dependencies', () => {
    const pkg = ledgePkg();
    const shipped = shippedPackage(pkg);
    expect(shipped.devDependencies).toBeUndefined();
    expect(shipped.scripts).toBeUndefined();
    for (const m of WINDOWS_MODULES) {
      expect(pkg.dependencies?.[m], `${m} stays out of the npm package`).toBeUndefined();
      expect(shipped.dependencies[m]).toBe(pkg.devDependencies[m]);
    }
    for (const [name, range] of Object.entries(pkg.dependencies)) expect(shipped.dependencies[name]).toBe(range);
    expect(() => shippedPackage({ ...pkg, devDependencies: {} })).toThrow(/no dev dependency node-pty/);
  });

  it('has a lockfile made from the package as it ships now (regenerate it with node scripts/windows-runtime/lock.mjs)', () => {
    const lock = JSON.parse(read('scripts/windows-runtime/package-lock.json'));
    const shipped = shippedPackage(ledgePkg());
    expect(lock.packages[''].dependencies).toEqual(shipped.dependencies);
    expect(lock.packages[''].optionalDependencies).toEqual(shipped.optionalDependencies);
    for (const [path, entry] of Object.entries<{ resolved?: string; integrity?: string; link?: boolean }>(lock.packages)) {
      if (path === '' || entry.link) continue;
      expect(entry.resolved, path).toMatch(/^https:\/\/registry\.npmjs\.org\//);
      expect(entry.integrity, path).toMatch(/^sha512-/);
    }
    for (const m of WINDOWS_MODULES) expect(lock.packages[`node_modules/${m}`], m).toBeDefined();
  });

  it('stamps the lockfile with the version being built', () => {
    const lock = JSON.parse(read('scripts/windows-runtime/package-lock.json'));
    const stamped = lockFor(lock, '9.9.9-rc.1');
    expect(stamped.version).toBe('9.9.9-rc.1');
    expect(stamped.packages[''].version).toBe('9.9.9-rc.1');
    expect(stamped.packages[''].dependencies).toEqual(lock.packages[''].dependencies);
    expect(lock.packages[''].version).not.toBe('9.9.9-rc.1');
  });

  it('names each build apart, with only the characters Desktop accepts in a folder name', () => {
    expect(buildStamp('0.84.0', '0123456789abcdef0123', '51145123782')).toBe('0.84.0+g0123456789ab+r51145123782');
    expect(buildStamp('0.84.0', undefined, undefined)).toBe('0.84.0');
    expect(buildStamp('0.84.0', 'x y', '1/2')).toBe('0.84.0+gx-y+r1-2');
    // crates/ledge-native/src/runtime.rs `stamp`: [0-9A-Za-z.+-], 100 characters at most.
    expect(buildStamp('0.84.0-rc.1', 'f'.repeat(40), '9'.repeat(20))).toMatch(/^[0-9A-Za-z.+-]{1,100}$/);
  });

  it('refuses a download whose SHA-256 differs', () => {
    const buf = Buffer.from('node');
    const good = createHash('sha256').update(buf).digest('hex');
    expect(() => verifySha256(buf, good, 'x')).not.toThrow();
    expect(() => verifySha256(Buffer.from('nodf'), good, 'node.zip')).toThrow(/checksum mismatch for node\.zip/);
  });

  it('lays the runtime out as Desktop reads it', () => {
    const l = layout('R');
    const rust = read('crates/ledge-native/src/runtime.rs');
    const native = read('crates/ledge-native/src/native.rs');
    // core\node.exe, core\ledge\dist\cli\index.js, core\BUILD; git\bin\bash.exe, git\cmd, git\VERSION.
    expect(l.node.replaceAll('\\', '/')).toBe('R/core/node.exe');
    expect(l.cli.replaceAll('\\', '/')).toBe('R/core/ledge/dist/cli/index.js');
    expect(l.build.replaceAll('\\', '/')).toBe('R/core/BUILD');
    expect(l.bash.replaceAll('\\', '/')).toBe('R/git/bin/bash.exe');
    expect(l.gitCmd.replaceAll('\\', '/')).toBe('R/git/cmd');
    expect(l.gitVersion.replaceAll('\\', '/')).toBe('R/git/VERSION');
    expect(rust).toContain('core.join("node.exe")');
    expect(rust).toContain('core.join("ledge").join("dist").join("cli").join("index.js")');
    expect(rust).toContain('bundle.join("core").join("BUILD")');
    expect(rust).toContain('bundle.join("git").join("VERSION")');
    expect(rust).toContain('git.join("bin").join("bash.exe")');
    expect(rust).toContain('git.join("cmd")');
    expect(native).toContain('resource_dir?.join("runtime")');
    // The installer carries that folder as a resource named runtime.
    expect(JSON.parse(read('apps/desktop/src-tauri/tauri.runtime.conf.json'))).toEqual({ bundle: { resources: { 'runtime/': 'runtime/' } } });
  });
});

describe('the Windows release build', () => {
  const workflow = () => read('.github/workflows/release.yml');

  const env = (w: string, k: string) => w.match(new RegExp(`^  ${k}: (\\S+)$`, 'm'))?.[1];

  it('builds one Desktop and bundles it twice: the normal installer as before, then the one with the runtime', () => {
    const w = workflow();
    const assemble = w.indexOf('node scripts/windows-runtime/assemble.mjs apps/desktop/src-tauri/runtime');
    const build = w.indexOf('pnpm tauri build\n');
    const normal = w.indexOf('Save-Installer desktop-out "Ledge.Desktop_$($env:VERSION)_x64-setup.exe"');
    const bundle = w.indexOf('pnpm tauri bundle --bundles nsis --config src-tauri/tauri.runtime.conf.json');
    const noWsl = w.indexOf('Save-Installer desktop-no-wsl-out "Ledge.Desktop_$($env:VERSION)_x64-$($env:NO_WSL_NAME)-setup.exe"');
    expect(assemble).toBeGreaterThan(0);
    // The normal installer is built without the runtime and set aside before the second bundle writes over its file.
    expect(build).toBeGreaterThan(assemble);
    expect(normal).toBeGreaterThan(build);
    expect(bundle).toBeGreaterThan(normal);
    expect(noWsl).toBeGreaterThan(bundle);
    expect(w).not.toContain('pnpm tauri build --config');
    // No `if:` on either step: the dry run builds both.
    for (const at of [assemble, build]) expect(w.slice(w.lastIndexOf('- name:', at), at)).not.toMatch(/^\s+if:/m);
  });

  it('keeps both installers of a dry run, each its own artifact', () => {
    const w = workflow();
    expect(w).toMatch(/name: ledge-desktop-installer\n\s+path: desktop-out\/\*/);
    expect(w).toMatch(/name: ledge-desktop-installer-\$\{\{ env\.NO_WSL_NAME \}\}\n\s+path: desktop-no-wsl-out\/\*/);
  });

  it('publishes each kind with its own manifest and alias, the normal ones unchanged', () => {
    const w = workflow();
    expect(env(w, 'NO_WSL_NAME')).toBe('no-wsl');
    expect(w).toContain("Set-Content -Path latest-desktop.json");
    expect(w).toContain("node scripts/latest-json.mjs $env:TAG $noWslExe release-notes.md | Set-Content -Path $env:NO_WSL_FEED");
    expect(w).toContain("'Ledge.Desktop_x64-setup.exe'");
    expect(w).toContain('"Ledge.Desktop_x64-$($env:NO_WSL_NAME)-setup.exe"');
    const assets = w.match(/\$assets = @\(\$desktopExe, "\$desktopExe\.sig", \$desktopLatest[\s\S]*?\)\n/)?.[0] ?? '';
    for (const a of ["'latest-desktop.json'", '$noWslExe', '"$noWslExe.sig"', '$noWslLatest', '$env:NO_WSL_FEED']) expect(assets, a).toContain(a);
    // A pre-release carries both installers and no manifest.
    expect(w).toContain(`$assets = @($desktopExe, "$desktopExe.sig", $noWslExe, "$noWslExe.sig", 'ledge-mobile-build.json')`);
    expect(w).toContain('for feed in latest-desktop.json "$NO_WSL_FEED"; do');
  });

  it('names the same feed as the one a no-wsl install reads', () => {
    const feed = env(workflow(), 'NO_WSL_FEED');
    expect(feed).toBe('latest-desktop-no-wsl.json');
    const rust = read('crates/ledge-native/src/native.rs').match(/pub const NO_WSL_FEED: &str =\s*"([^"]+)"/)?.[1];
    expect(rust).toBe(`https://github.com/kl-ledge/ledge/releases/latest/download/${feed}`);
    // The normal install keeps tauri.conf.json's endpoint.
    const conf = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json'));
    expect(conf.plugins.updater.endpoints).toEqual(['https://github.com/kl-ledge/ledge/releases/latest/download/latest-desktop.json']);
    // The kind is what the install carries: the stamp assemble.mjs writes in the runtime's core.
    expect(read('crates/ledge-native/src/native.rs')).toContain('r.join("runtime").join("core").join("BUILD")');
    expect(layout('runtime').build.replace(/\\/g, '/')).toBe('runtime/core/BUILD');
  });

  it('keeps the assembled runtime out of git', () => {
    expect(read('.gitignore')).toMatch(/^apps\/desktop\/src-tauri\/runtime\/$/m);
  });
});

describe('the install step of the Windows installer', () => {
  const macro = () => {
    const m = read('apps/desktop/src-tauri/windows/hooks.nsh').match(/!macro NSIS_HOOK_PREINSTALL\n([\s\S]*?)!macroend/);
    expect(m).toBeTruthy();
    return m![1]!;
  };

  it('clears the runtime a previous install left in the install folder, so one kind over the other switches kinds', () => {
    const body = macro();
    const guard = body.indexOf('IfFileExists "$INSTDIR\\runtime\\core\\BUILD" 0 ledge_runtime_cleared');
    const close = body.indexOf('!insertmacro CheckIfAppIsRunning "$INSTDIR\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"');
    const clear = body.indexOf('RMDir /r "$INSTDIR\\runtime"');
    expect(body.indexOf('StrCmp $INSTDIR "" ledge_runtime_cleared')).toBeGreaterThan(-1);
    expect(body.indexOf('StrCmp $INSTDIR "" ledge_runtime_cleared')).toBeLessThan(guard);
    expect(guard).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(guard);
    expect(clear).toBeGreaterThan(close);
    expect(body.indexOf('ledge_runtime_cleared:')).toBeGreaterThan(clear);
    // Only the install folder's runtime: Desktop's copies under %LOCALAPPDATA% are what running agents use.
    expect(body).not.toMatch(/RMDir \/r "\$LOCALAPPDATA/);
  });
});

describe('the uninstall step of the Windows installer', () => {
  const hooks = () => read('apps/desktop/src-tauri/windows/hooks.nsh');
  const macro = () => {
    const m = hooks().match(/!macro NSIS_HOOK_PREUNINSTALL\n([\s\S]*?)!macroend/);
    expect(m).toBeTruthy();
    return m![1]!;
  };

  it('does nothing during an update: Tauri runs the uninstaller, if at all, with /UPDATE', () => {
    const body = macro().split('\n').filter(l => !l.trim().startsWith(';'));
    expect(body[0]!.trim()).toBe('${If} $UpdateMode <> 1');
    expect(body.filter(l => l.trim()).at(-1)!.trim()).toBe('${EndIf}');
  });

  it('does nothing where Desktop never ran natively: no runtime copy, no step', () => {
    const body = macro();
    expect(body).toMatch(/IfFileExists "\$LOCALAPPDATA\\\$\{BUNDLEID\}\\runtime\\core-\*" 0 ledge_runtime_done/);
    const guard = body.indexOf('IfFileExists "$LOCALAPPDATA\\${BUNDLEID}\\runtime\\core-*"');
    for (const act of ['nsExec::Exec', 'CheckIfAppIsRunning']) {
      expect(body.indexOf(act), act).toBeGreaterThan(guard);
    }
    expect(body.indexOf('ledge_runtime_done:')).toBeGreaterThan(body.lastIndexOf('nsExec::Exec'));
  });

  it('does nothing when an installer of another version runs it in place: the agents outlive that install too', () => {
    const body = macro();
    const guard = body.indexOf('StrCmp $EXEDIR $INSTDIR ledge_runtime_done');
    expect(guard).toBeGreaterThan(0);
    for (const act of ['nsExec::Exec', 'CheckIfAppIsRunning']) expect(body.indexOf(act), act).toBeGreaterThan(guard);
  });

  it('stops only a node.exe whose path lies under the runtime folder', () => {
    const stop = macro().split('\n').find(l => l.includes('Stop-Process'))!;
    expect(stop).toContain("$$r = ($$env:LOCALAPPDATA + '\\${BUNDLEID}\\runtime\\').ToLower()");
    expect(stop).toContain('Get-Process -Name node');
    expect(stop).toContain('Where-Object { $$_.Path -and $$_.Path.ToLower().StartsWith($$r) }');
    expect(stop).not.toMatch(/taskkill|\/IM node/i);
  });

  it('closes Desktop first, then removes the hooks with a finished copy, then stops', () => {
    const body = macro();
    const close = body.indexOf('CheckIfAppIsRunning');
    const uninstall = body.indexOf('\\ledge\\dist\\cli\\index.js" uninstall');
    const stop = body.indexOf('Stop-Process');
    expect(close).toBeGreaterThan(0);
    expect(uninstall).toBeGreaterThan(close);
    expect(stop).toBeGreaterThan(uninstall);
    expect(body).toContain('IfFileExists "$LOCALAPPDATA\\${BUNDLEID}\\runtime\\$1\\.complete" ledge_runtime_found');
  });
});
