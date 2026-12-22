# OpenRig's update and database backups (#164, lot 2)

Date: 2026-12-22. Status: **draft, waiting for the owner's approval**. Mockup validated by the owner on 2026-12-22:
`docs/mockups/ledge-openrig-screens-complete.html`, states `maj`, `maj-oui`, `maj-cours`, `maj-echec`, `maj-retour`,
`sauvegardes`, the card « Mises à jour et sauvegardes », and the setting « Me signaler une nouvelle version ». It builds on lot 1
(`2026-12-22-openrig-infrastructure-design.md`).

## 1. Why

OpenRig moves fast (0.8.1 is installed, 0.8.3 is out) and has no update command. Updating by hand means knowing npm, stopping the
right service and saving a database that a new version converts at its first start, with no way back. The owner wants Ledge to
say that a version exists, to do the whole thing on a yes, and to be able to come back.

## 2. Decided by the owner

- Ledge proposes, and updates only on a yes. Never by itself.
- When the new version does not start, « Revenir à 0.8.1 » puts the saved database back. Never by itself.
- The new version is downloaded and tried **before** OpenRig is stopped (a step the mockup does not show).
- Studio's folder is saved and put back with the database.
- A new version is looked for once a day and on « Vérifier ».
- « Nouveautés » opens the version's page on GitHub.

Points marked *call* below are Ledge's proposals, made after a builder's reading of this document; the owner can change them.

## 3. Goals, non-goals, anti-goals

Goals
- The card says: installed version, when it was last checked, last backup, space used.
- One confirmation tells what will happen, how many seats work, and what is saved. The steps are then followed live, from any
  window, and go on when Desktop is closed.
- Each failure ends in a named state, with OpenRig running again whenever that is possible.
- Backups can be made, listed, opened and deleted one by one, also when OpenRig is stopped.

Non-goals
- Updating OpenRig on native Windows or in an install that npm did not make: Ledge shows the version and says it cannot update it.
- A scheduled backup. Restoring an arbitrary backup from the list: only the one an update made, after a start that failed.
- Phone, TUI, island.

Anti-goals
- « À jour » when the registry did not answer. It says « non vérifié ».
- A backup that misses rows and says nothing.
- A backup deleted by Ledge alone.
- Leaving OpenRig stopped without saying so.

## 4. Approaches

1. **Prepare aside, then npm in place.** Chosen. The new version is installed in a temporary folder and run once
   (`--version`), and the old package is copied, while OpenRig works. Then stop, save, install, start, check. Network, Node and
   npm failures appear before the stop, and coming back works offline. Cost: about 320 MB during the update, 157 MB kept until the
   next one, one more step.
2. npm in place, OpenRig's own recipe. Less code, but the network fails with OpenRig stopped, and coming back needs the network.
3. One folder per version and a link. Instant switch, but the service, the PATH and the paths written in the seats change, and a
   manual `npm i -g` breaks it.

## 5. What the owner sees

The card (last in the grid, first when a version is available, as drawn)
- « Mises à jour et sauvegardes »: OpenRig, Vérifié, Sauvegarde, Place prise; « Vérifier », « Sauvegardes… ».
- « Mise à jour d'OpenRig », pill « 0.8.3 disponible »: « Mettre à jour… », « Nouveautés ». The menu's dot turns amber.
- While an update runs, the card shows its current step, and opens the dialog again.

The confirmation and the steps are the mockup's, with one step first:
1. Télécharger et essayer la 0.8.3
2. Arrêter OpenRig
3. Sauvegarder la base
4. Installer `@openrig/cli@0.8.3`
5. Redémarrer et vérifier

« OpenRig est arrêté environ une minute » stays only if the trial confirms it; otherwise the measured time replaces it.

How it ends
- **Failed at step 1**: OpenRig was never stopped. The mockup's `maj-echec`, with step 1 crossed and « Rien n'a changé ».
- **Failed at steps 2 to 4**: the old package goes back if it was replaced, OpenRig starts again, `maj-echec` as drawn. If
  OpenRig cannot be stopped, nothing is copied or installed.
- **Failed at step 5**: `maj-retour`, with « Revenir à 0.8.1… », « Réessayer le démarrage », « Voir le journal ». « Revenir à » asks
  once more, saying the time of the backup and that what was written since is kept aside, not used.
- **The old version does not start either**: the card says OpenRig is stopped, with the log. No loop of attempts.

« Sauvegardes de la base » is the mockup's list. Backups made by hand (`openrig.sqlite.before-*`, `backups/openrig-before-*`)
are listed too. « Ouvrir le dossier » shows only for this PC. « Supprimer… » asks for a confirmation, and is refused for the
backup of an update that is not finished.

Settings › OpenRig gets « Me signaler une nouvelle version », on by default. Off: no daily check, no dot; « Vérifier » still works.

## 6. How it works

Reading the versions
- Installed: the package that the real path of `rig` leads to. Running: `/healthz`. Latest: the `latest` tag on the npm registry,
  asked through npm so that the owner's proxy and registry apply. Nothing about the owner is sent.
- npm is the one of the Node that owns that `rig`, not Ledge's.

Verdict of a start: `/healthz` answers with the expected version and a new pid. The exit code of `rig daemon start` is not used: it
is 1 when only Studio is late. OpenRig gives itself 180 s to be ready, so Ledge waits 4 minutes, and the drawn « aucune réponse
après 2 min » becomes « après 4 min » (*call*). A start that is only slow is left alone: if the new version answers after that,
however it was started, the update has succeeded. Once the new version has answered, « Revenir à » is no longer offered: it would
drop real work (*call*). While a failed start waits for an answer from the owner, no other update can begin.

A backup
- `~/.openrig/backups/ledge-<date>/`, mode 0700, files 0600: the database has the messages in it.
- The database is copied through SQLite's backup API, off the main thread, then checked (`integrity_check`, and the row count of
  the event tables against the source when OpenRig is stopped). Copying the file alone loses what is in the `-wal`.
- `node:sqlite`'s `backup()` needs Node 22.16; below that, `VACUUM INTO` does it. The database's path comes from `daemon.json`.
- Studio's folder and OpenRig's bundled plugins (`~/.openrig/plugins`) are copied beside it. A small file says: from which version, to which one, when, sizes. No content.
- It works with OpenRig running (« Sauvegarder maintenant ») and stopped.

Coming back to the old version
- Check that no OpenRig process lives; move the current database, its `-wal` and `-shm`, Studio and the plugins aside, together; put
  the saved ones back; put the kept package back; start; check. Nothing is deleted.
- What was set aside is listed in « Sauvegardes », counted in « Place prise » and can be deleted there; so is the kept package's
  size (*call*).
- The global skills that a new version installed for the agents (outside `~/.openrig`) stay in their new version (*call*): Ledge does
  not touch the owner's skills, and the confirmation says it.

Surviving a restart of Ledge
- The daemon does the work, not Desktop. Each step is written to `~/.ledge/openrig/update.json` before it starts.
- During an OpenRig update the daemon refuses its own update, and Desktop's automatic one tries again when it ends. Today Desktop
  tries once per run, so this is new work there; an older Desktop catches up at its next start.
- If the daemon dies all the same, at its next start it reads the file. Before the stop: it drops the temporary folder. Between the
  stop and the end of the install: it puts the old package back and starts OpenRig. After the install: it checks, and shows the
  result as if it had never left. In the middle of « Revenir à »: it finishes the return, whose yes was given (*call*); each move of a
  file is written before it is made, so that OpenRig never starts on an empty database.
- npm runs in its own systemd scope, whose name is in the file: it can outlive Ledge, so the recovery ends it before it touches a
  file.
- OpenRig must not start by itself meanwhile. Its service is enabled, so a restart of the PC would start it on a half-installed
  package: the service gets a condition that refuses to start while an update is marked as running. A seat or a terminal can also
  start it (`rig up`): Ledge checks before each step that nothing runs, stops it once more, and otherwise ends in `maj-echec`.

Starting again brings back what the owner chose for a start (« Relancer les rigs qui tournaient », « Démarrer sans le kernel »): the
request carries the choice and the file keeps it. A rig that does not come back is shown as after any start; the update is still a
success (*call*).

A stop that OpenRig did not record as clean does not stop the update (*call*): the process must be gone and the copy must pass its
check, whatever the record says.

The install at step 4 uses what step 1 downloaded, offline. What npm wrote goes to « Journal », tab « Commandes de Ledge », without
the proxy's address.

« Me signaler une nouvelle version » is kept by the daemon, per machine, and the daemon does the daily check (*call*): it works with
Desktop closed.

Before the stop, the daemon refuses with a clear reason when: npm's folder is not writable, less than 500 MB are free, `rig` was
not installed by npm (it then gives the command to run), the running OpenRig is not the one `rig` leads to, another action or update runs (the second front follows the first).

Wire: one new message family with its own capability, `openrigUpdate`: read (versions, backups, progress, the daily check's setting), check, set, start, retry the
start, come back, back up, delete. Progress is pushed. An older Ledge shows no card, as lot 1 does.

Seats keep working in tmux: they live outside OpenRig's service. Nothing passes between them meanwhile. The confirmation says it.

## 7. Proof

- Unit tests for each failure above, with a false npm, a false OpenRig and a real SQLite database in WAL mode, rows in the `-wal`.
- A real trial apart: its own `OPENRIG_HOME`, port, npm prefix and tmux. 0.8.1 → 0.8.3, a new version that does not answer, coming
  back, Ledge killed at each step, the PC's restart (the service started by systemd) at each step, and what systemd does when `rig daemon start` exits 1.
- Then once on the owner's OpenRig, with their go.
- Screenshots of each state, dark and light, against the mockup. A « What's up ? » clip. The guide.

## 8. Left to the builder

File names, the exact shape of the messages, how the copy leaves the main thread, how progress is throttled.

## 9. Not proven yet

OpenRig's database going back to 0.8.1 after 0.8.3 converted it is avoided, not solved: the saved one is used. The seats surviving a
real stop, and the real length of the stop, come from reading, not from a trial.
