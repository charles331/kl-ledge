const USAGE = `ledge <claude|codex|cursor|agy> [--name <bot>] [-- args]     start an agent in a tracked session
ledge attach [--read-only] <id>                              put this terminal on a running session
ledge shell [--nonce <hex32>] <dir>                          print the line that starts your login shell in <dir> with Ledge's marks
ledge daemon                                                 run the daemon in the foreground
ledge hook [codex|cursor|agy] <Event>                        receive a hook (reads JSON on stdin)
ledge setup                                                  install hooks and ~/.ledge
ledge uninstall [--purge]                                    remove hooks, service and link (--purge: ~/.ledge too)
ledge status [--all] [--json]                                list the sessions with their ids (--all: the archived ones too)
ledge who [--json [--all-machines]]                          list the live sessions, on every machine (name, tool, state, project, branch, topic)
ledge archive|unarchive|resume <session>… [--json]           archive (--close: close a running one first), restore, resume sessions
ledge rename <session> "<topic>" | move <session> <project>  change a session's topic, file it in a project
ledge delete <session>… --yes                                delete sessions for good (the user only, not an agent session)
ledge send [<machine>:]<nom> "<message>" [--summary <texte>] write to another Ledge session, here or on another machine
ledge read <id>                                              print a long message whole (the id is in its pointer)
ledge send|task|read … --from <programme>                    the same from a program outside Ledge (a script, a timer)
ledge brain [<nom>]                                          what Ledge knows of itself and of your environment (your notes)
ledge brain propose|flag …                                   a session proposes a fact for a note, or flags one; the user decides
ledge task <give|list|show|take|done|refuse|pass|cancel> …   give another session work, take it, close it (ledge task: details)
ledge routine <add|once|list|show|run|pause|resume|edit|rm> … wake a standing session at set times (ledge routine: details)
ledge report bug|feature "<titre>" "<détail>" | status <id> an agent reports a bug of Ledge or an idea; the user creates the issue
ledge decide [<id> "<réponse>"]                               the decisions sessions wait for from you; answer one
ledge handover "<bilan>" | show                              the relief brief, when Ledge asks for it; show: read your predecessor's
ledge close <session>… [--json]                              close sessions cleanly (their conversation stays resumable)
ledge adopt <session>                                        Bring into Ledge: drive a session started without Ledge
ledge tui [--notify bell|osc9|off] [--here]                  follow and answer the sessions (in a Ledge tab of Windows Terminal unless --here)
ledge bridge [--peer]                                        exchange Ledge messages over SSH stdio (--peer: another machine's daemon)
ledge --version                                              print the installed version`;


async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'daemon': { const [{ startDaemon }, { createOpenRigUpdates }] = await Promise.all([import('../daemon/index.js'), import('../daemon/openrigUpdates.js')]); await startDaemon({ exitOnStop: true, openrigUpdates: createOpenRigUpdates }); await new Promise(() => {}); return 0; }
    case 'panehost': {
      // The agents' panes on Windows (panes/host.ts): started by the daemon, detached, it outlives it.
      const [{ startPaneHost }, { panehostPath }, { readDaemonToken }, { paths }, { log }] = await Promise.all([
        import('../panes/host.js'), import('../panes/protocol.js'), import('../auth.js'), import('../paths.js'), import('../log.js')
      ]);
      const token = readDaemonToken();
      if (!token) { console.error('ledge panehost: no daemon token yet (start the daemon first)'); return 1; }
      // The agents live in this process: a stray error is logged, never allowed to end it and them with it.
      process.on('uncaughtException', e => log(`pane host: uncaught ${e.stack ?? e.message}`));
      process.on('unhandledRejection', e => log(`pane host: unhandled ${(e as Error)?.stack ?? String(e)}`));
      try { await (await startPaneHost({ path: panehostPath(process.platform, paths().dir, token), token })).closed; }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') return 0; throw e; }
      return 0;
    }
    case '--version': case 'version': { const { LEDGE_VERSION } = await import('../version.js'); console.log(LEDGE_VERSION); return 0; }
    // `--from-update` is the daemon's own update running the setup of the version it just installed (run-update.ts).
    case 'setup': { const { runSetup } = await import('./setup.js'); for (const l of await runSetup({ fromUpdate: rest.includes('--from-update') })) console.log(l); return 0; }
    // Run by openrig-daemon.service (ExecStartPre/ExecStartPost, #161), not by hand: archives a stale daemon.json, restores the rigs once per boot.
    case 'openrig-service': { const { runOpenrigService } = await import('../daemon/openrigService.js'); const { findRig } = await import('../daemon/openrig.js'); return runOpenrigService(rest, { findRig }); }
    case 'uninstall': {
      const { runUninstall, uninstallArgs } = await import('./uninstall.js');
      const args = uninstallArgs(rest);
      if (!args) { console.log(USAGE); return rest.every(a => a === '--help' || a === '-h') ? 0 : 1; }
      const r = await runUninstall(args); for (const l of r.lines) console.log(l); return r.ok ? 0 : 1;
    }
    case 'status': { const { runStatus } = await import('./sessions.js'); const r = await runStatus(rest); console.log(r.line); return r.code; }
    case 'who': {
      if (rest.some(a => a !== '--json' && a !== '--all-machines') || (rest.includes('--all-machines') && !rest.includes('--json'))) { console.log(USAGE); return 1; }
      const { printWho } = await import('./who.js'); console.log(await printWho({ json: rest.includes('--json'), allMachines: rest.includes('--all-machines') })); return 0;
    }
    case 'archive': case 'unarchive': case 'resume': case 'rename': case 'move': case 'delete': {
      const { runSessionCommand } = await import('./sessions.js'); const r = await runSessionCommand(cmd, rest); console.log(r.line); return r.code;
    }
    case 'send': { const { sendMessage } = await import('./send.js'); const r = await sendMessage(rest); console.log(r.line); return r.code; }
    case 'brain': {
      if (rest[0] === 'propose' || rest[0] === 'flag') { const { runBrainWrite } = await import('../brain/cli.js'); const r = await runBrainWrite(rest); console.log(r.line); return r.code; }
      const { runBrain } = await import('../brain/index.js'); const r = await runBrain(rest); console.log(r.line); return r.code;
    }
    case 'read': { const { readMessage } = await import('./send.js'); const r = await readMessage(rest); console.log(r.line); return r.code; }
    case 'routine': { const { runRoutine } = await import('./routine.js'); const r = await runRoutine(rest); console.log(r.line); return r.code; }
    case 'task': { const { runTask } = await import('./task.js'); const r = await runTask(rest); console.log(r.line); return r.code; }
    case 'report': { const { runReport } = await import('./report.js'); const r = await runReport(rest); console.log(r.line); return r.code; }
    case 'decide': { const { runDecide } = await import('./decide.js'); const r = await runDecide(rest); console.log(r.line); return r.code; }
    case 'handover': { const { runHandover } = await import('./handover.js'); const r = await runHandover(rest); console.log(r.line); return r.code; }
    case 'adopt': { const { runAdopt } = await import('./adopt.js'); const r = await runAdopt(rest); console.log(r.line); return r.code; }
    case 'close': { const { runClose } = await import('./action.js'); const r = await runClose(rest); console.log(r.line); return r.code; }
    case 'tui': { const { runTui } = await import('../tui/index.js'); return runTui(rest); }
    case 'bridge': {
      // `--peer`: another machine's daemon linking to this one (cross-machine sessions); without it, a front's link.
      if (rest.includes('--peer')) { const { peerBridge } = await import('./bridge.js'); await peerBridge(); return 0; }
      const { bridge } = await import('./bridge.js'); await bridge(); return 0;
    }
    case 'claude': case 'codex': case 'cursor': case 'agy': { const { launch } = await import('./launch.js'); return launch(cmd, rest); }
    case 'shell': { const { shell } = await import('./shell.js'); return shell(rest); }
    case 'attach': { const { attach } = await import('./attach.js'); return attach(rest.find(a => !a.startsWith('--')) ?? '', { readOnly: rest.includes('--read-only') }); }
    default: console.log(USAGE); return cmd ? 1 : 0;
  }
}

/** Every command but `hook` (index.ts runs that one without loading this file): runs it, then exits with its code. */
export function runCli(argv: string[]): void {
  main(argv).then(code => process.exit(code), e => { console.error(`ledge: ${(e as Error).message}`); process.exit(1); });
}
