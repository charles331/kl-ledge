import { describe, it, expect } from 'vitest';
import { envCommand, loginShellEnv, parseEnv } from '../src/shell-path.js';
import { parseRegistryFile, registryFileReader, windowsRegistryEnv, userEnv, overlayEnv, type RegistrySnapshot, type RegValues } from '../src/shell-path.js';
import { readFileSync } from 'node:fs';
import { linuxOnly } from './platform.js';

describe('envCommand', () => {
  it('asks any login shell for its environment, NUL-separated', () => {
    expect(envCommand('/usr/bin/fish')).toEqual(['/usr/bin/fish', '-l', '-c', 'env -0']);
    expect(envCommand('/bin/bash')).toEqual(['/bin/bash', '-l', '-c', 'env -0']);
  });
});

describe('parseEnv', () => {
  it('keeps values with = and newlines, drops shell-local variables', () => {
    expect(parseEnv('PATH=/a:/b\0HTTPS_PROXY=http://p:8080\0X=a=b\nc\0PWD=/tmp\0SHLVL=2\0_=/usr/bin/env\0'))
      .toEqual({ PATH: '/a:/b', HTTPS_PROXY: 'http://p:8080', X: 'a=b\nc' });
  });
});

describe('loginShellEnv', () => {
  linuxOnly('linux-flow')('returns the environment a login shell starts with', async () => {
    const env = await loginShellEnv({ shell: '/bin/sh', command: () => ['/bin/sh', '-c', 'HTTPS_PROXY=http://p:8080 env -0'] });
    expect(env.PATH?.split(':')).toContain('/usr/bin');
    expect(env.HTTPS_PROXY).toBe('http://p:8080');
    expect(env.PWD).toBeUndefined();
  });
  it('returns nothing when the shell cannot run or prints no PATH', async () => {
    expect(await loginShellEnv({ shell: '/nonexistent/shell' })).toEqual({});
    expect(await loginShellEnv({ shell: '/bin/sh', command: () => ['/bin/sh', '-c', 'exit 3'] })).toEqual({});
    expect(await loginShellEnv({ shell: '/bin/sh', command: () => ['/bin/sh', '-c', 'printf ""'] })).toEqual({});
  });
  it('gives up on a shell that hangs', async () => {
    expect(await loginShellEnv({ shell: '/bin/sh', timeoutMs: 100, command: () => ['/bin/sh', '-c', 'sleep 5'] })).toEqual({});
  });
});

describe('the user environment on Windows (registry)', () => {
  const sz = (value: string) => ({ type: 'REG_SZ' as const, value }), ex = (value: string) => ({ type: 'REG_EXPAND_SZ' as const, value });
  const USER: RegValues = {
    Path: ex('C:\\Users\\u\\node;%USERPROFILE%\\bin'),
    TEMP: ex('%USERPROFILE%\\AppData\\Local\\Temp'),
    'IntelliJ IDEA': sz('C:\\Program Files\\JetBrains\\bin'),
    Weird: ex('%NOPE%\\x'),
    Empty: sz(''),
  };
  const MACHINE: RegValues = {
    Path: ex('%SystemRoot%\\system32;C:\\Program Files\\Git\\cmd'),
    TEMP: ex('%SystemRoot%\\TEMP'),
    JAVA_HOME: sz('C:\\jdk'),
  };
  const snap = (s: Partial<RegistrySnapshot>) => async (): Promise<RegistrySnapshot> => ({ machine: {}, logon: {}, user: {}, ...s });
  const read = snap({ machine: MACHINE, user: USER });

  it('machine then user, the user winning, Path joined, %VAR% expanded, an unknown one kept', async () => {
    const env = await windowsRegistryEnv(read, { USERPROFILE: 'C:\\Users\\u', SystemRoot: 'C:\\WINDOWS' });
    expect(env.Path).toBe('C:\\WINDOWS\\system32;C:\\Program Files\\Git\\cmd;C:\\Users\\u\\node;C:\\Users\\u\\bin;C:\\Users\\u\\.local\\bin'); // + Claude Code's per-user folder
    expect(env.TEMP).toBe('C:\\Users\\u\\AppData\\Local\\Temp');
    expect(env.JAVA_HOME).toBe('C:\\jdk');
    expect(env.Weird).toBe('%NOPE%\\x');
    expect(env['IntelliJ IDEA']).toBe('C:\\Program Files\\JetBrains\\bin');
  });

  it('keeps the daemon\'s own Path folders after the registry\'s (what Desktop adds: its Git, the agents it installed)', async () => {
    const env = await windowsRegistryEnv(read, { USERPROFILE: 'C:\\Users\\u', SystemRoot: 'C:\\WINDOWS', Path: 'C:\\Ledge\\git\\cmd;C:\\WINDOWS\\system32;C:\\Ledge\\codex' });
    expect(env.Path).toBe('C:\\WINDOWS\\system32;C:\\Program Files\\Git\\cmd;C:\\Users\\u\\node;C:\\Users\\u\\bin;C:\\Ledge\\git\\cmd;C:\\Ledge\\codex;C:\\Users\\u\\.local\\bin');
  });

  it('takes the logon values (Volatile Environment) over the machine ones: USERNAME is the user, not SYSTEM', async () => {
    const env = await windowsRegistryEnv(snap({ logon: { USERNAME: sz('u'), USERPROFILE: sz('C:\\Users\\u') }, machine: { USERNAME: sz('SYSTEM'), HOMEDIR: ex('C:\\Users\\%USERNAME%') } }), {});
    expect(env.USERNAME).toBe('u');
    expect(env.HOMEDIR).toBe('C:\\Users\\u');
  });

  it('expands a REG_EXPAND_SZ that references another one', async () => {
    const env = await windowsRegistryEnv(snap({ user: { JAVA_HOME: ex('%USERPROFILE%\\jdk'), Path: ex('%JAVA_HOME%\\bin') } }), { USERPROFILE: 'C:\\Users\\u' });
    expect(env.JAVA_HOME).toBe('C:\\Users\\u\\jdk');
    expect(env.Path).toBe('C:\\Users\\u\\jdk\\bin;C:\\Users\\u\\.local\\bin');
  });

  it('with no snapshot (no Desktop), the daemon\'s own Path and the agents\' folders, as when a key could not be read', async () => {
    const env = await windowsRegistryEnv(async () => null, { USERPROFILE: 'C:\\Users\\u', Path: 'C:\\WINDOWS;C:\\Ledge\\git' });
    expect(env).toEqual({ Path: 'C:\\WINDOWS;C:\\Ledge\\git;C:\\Users\\u\\.local\\bin' });
  });

  it('Desktop\'s file: version 1, string types only; anything else is no snapshot', () => {
    const text = JSON.stringify({ version: 1, machine: MACHINE, logon: {}, user: { ...USER, Count: { type: 'REG_DWORD', value: '1' }, Bad: { type: 'REG_SZ', value: 3 } } });
    expect(parseRegistryFile(text)).toEqual({ machine: MACHINE, logon: {}, user: USER });
    expect(parseRegistryFile(JSON.stringify({ version: 2, machine: MACHINE }))).toBeNull();
    expect(parseRegistryFile('not json')).toBeNull();
  });

  it('reads the file again only when it changed, never starts a process, and says once that it is missing', async () => {
    const files = new Map<string, { text: string; mtimeMs: number }>();
    let reads = 0;
    const fs = {
      stat: async (p: string) => { const f = files.get(p); if (!f) throw new Error('ENOENT'); return { mtimeMs: f.mtimeMs, size: f.text.length }; },
      readFile: async (p: string) => { reads++; return files.get(p)!.text; },
    };
    const reader = registryFileReader(() => 'C:\\l\\registry-env.json', fs);
    expect(await reader()).toBeNull();
    files.set('C:\\l\\registry-env.json', { text: JSON.stringify({ version: 1, machine: MACHINE, logon: {}, user: {} }), mtimeMs: 1 });
    expect((await reader())?.machine).toEqual(MACHINE);
    expect((await reader())?.machine).toEqual(MACHINE);
    expect(reads).toBe(1);
    files.set('C:\\l\\registry-env.json', { text: JSON.stringify({ version: 1, machine: {}, logon: {}, user: USER }), mtimeMs: 2 });
    expect((await reader())?.user).toEqual(USER);
    expect(reads).toBe(2);
  });

  it('nothing in the daemon runs reg.exe any more', () => {
    const src = readFileSync(new URL('../src/shell-path.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/reg(\.exe)?['" ]+query|\breg query\b/i);
  });

  it('overlayEnv: on Windows a variable is replaced whatever its case (PATH and Path are one); elsewhere case counts', () => {
    expect(overlayEnv({ PATH: 'old', A: '1' }, { Path: 'new' }, 'win32')).toEqual({ Path: 'new', A: '1' });
    expect(overlayEnv({ PATH: 'old' }, { Path: 'new' }, 'linux')).toEqual({ PATH: 'old', Path: 'new' });
  });

  it('userEnv: the registry on Windows, the login shell elsewhere', async () => {
    const calls: string[] = [];
    expect((await userEnv('win32', { registry: async () => { calls.push('reg'); return { A: '1' }; }, shell: async () => { calls.push('sh'); return {}; } })).A).toBe('1');
    await userEnv('linux', { registry: async () => { calls.push('reg'); return {}; }, shell: async () => { calls.push('sh'); return {}; } });
    expect(calls).toEqual(['reg', 'sh']);
  });
});
