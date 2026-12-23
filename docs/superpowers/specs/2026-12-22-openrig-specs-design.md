# OpenRig › Spécifications (#164, lot 4)

Date: 2026-12-22. Status: **written under the owner's go of 2026-12-22 for every lot of #164**; points marked *call* are Ledge's
own decisions, listed to the owner with the pull request. Mockup validated by the owner on 2026-12-22:
`docs/mockups/ledge-openrig-screens-complete.html`, screen « Spécifications » and the setting « Chercher `openrig/*.yaml` ».

## 1. Why

A spec says which agents make a team. Today Ledge shows roles, not specs; the specs kept in the owner's repositories are not shown
at all, a broken one disappears without a word, and nothing says that a running team no longer matches its spec.

## 2. Decided by the owner

Ledge looks for `openrig/*.yaml` in its projects' folders. No YAML editor in Ledge: the file opens in the chosen editor. A spec shipped
with OpenRig is duplicated before it is changed. « Lancer… » always asks. The screen replaces « Rôles ».

## 3. Goals, non-goals, anti-goals

Goals
- One list: « Dans tes dépôts », « À toi », « Livrées », « De Ledge », « Agents ». Nothing the « Rôles » page showed is lost.
- For a spec: Composition with its gaps, YAML, Rôles, Vérifier; Aligner, Dupliquer, Nouvelle, Lancer, Retirer.
- The repositories' specs stay readable when OpenRig is stopped.

Non-goals: workflows, which the library also holds (*call*); specs on other machines' folders beyond what their own Ledge
lists; the TUI and the phone.

Anti-goals
- Comparing or aligning a team with a spec that is not its own.
- Launching over an existing team, running or stopped.
- Losing a seat's open tasks when it is removed.
- A tick for a check OpenRig did not report.

## 4. Approaches

1. **A spec is its file.** The daemon lists the files (project folders, OpenRig's library, Ledge's own) and gives each an id; every request
   names an id of that list. Chosen: two specs can bear one name (`ledge-dev` is in the repository and in the library today), and a front
   can never make the daemon read or launch a free path.
2. Keep names as keys, as today. Rejected: Ledge can already compare to, and apply, the wrong file.
3. Register the repositories' specs in OpenRig's library. Rejected: it changes the owner's library for a display.

## 5. The screen

As the mockup draws it, with these differences (*calls*):
- **Vérifier** shows the stages and OpenRig's errors and warnings; no list of passed checks, since OpenRig does not give one.
- **Retirer** says that the spec leaves the library, that its text is kept as `rig.yaml.removed` and that the rest of its folder stays.
  OpenRig itself deletes the spec's YAML and nothing else: Ledge keeps that copy first. Only for specs under `~/.openrig/specs`.
- **A gap** needs two known values: a model OpenRig does not know is not a gap. A model or an access already set and waiting for the next
  resume reads « à sa prochaine reprise ». Seats are compared by role and count, so a second developer added on purpose is one « siège
  en trop », never checked in advance.
- **When Ledge does not know which file a running team came from**, Composition says to which file it compares, and « Aligner… » asks
  to confirm that file first.
- **Lancer** on a spec whose team is running: open it, or launch a copy under another name, as drawn. Whose team is stopped: « Reprendre
  cette équipe », or a copy under another name. No way to replace it.
- A spec whose members have different folders shows that a launch from Ledge puts them all in one.
- « Décrire l'équipe à Ledge » shows only when the coordinator receives.
- « Ouvrir dans … » shows for a machine the chosen editor can reach.

## 6. How it works

The list
- Each project folder's `openrig/*.yaml`, not deeper; `~/.openrig/specs`, the library's root, and `rig specs ls`. Worktrees of one
  repository are one entry, the main folder's. A file that looks like a rig spec (`rig.yaml`, or in an `openrig/` folder) and does not
  parse stays, with the line of the error. Off in Settings (per machine, kept by the daemon): no project folder is read.
- Symbolic links that leave the project folder are not followed. A file over 256 KB, or with more than 3000 YAML marks (line ends, brackets, commas, quotes…), is « illisible »: the parser would hold the daemon.

Checking: opening a spec, and a change of its file while it is on show, run `rig spec validate`, which records nothing. « Vérifier » runs
`rig up <path> --plan`, dated. A plan older than the file reads « à revérifier ». The spec that a check composes goes to a temporary folder:
today it overwrites the running team's own spec.

Launching: always by path. The daemon itself refuses when a team of that name exists, running or stopped. A launch longer than its limit
says to look at the team, never that it failed.

Aligning: models by `rig seat set-model`, access by the stored policy, a missing seat added, a seat too many removed with
`--fallback` to a live seat (the coordinator, else one the owner picks) so that its open tasks move; no live seat, no removal.

Duplicating: the folder is copied under `~/.openrig/specs/<name>` with its roles; a `local:` path or a seat's `cwd` that leaves the folder becomes
absolute, and the dialog says that the copy still depends on it; links are refused, 5 MB and 500 files at most, as for roles.

Wire: new messages behind the capability `openrigSpecs`; `openrig.launch` gains an optional spec id, sent only to a daemon that has the
capability. An older Ledge keeps the « Rôles » content, with the drawn « trop ancien » notice.

## 7. Proof

Unit tests with a fake `rig` and temporary folders; screens against each mockup state, dark and light; the guide and a « What's up ? » clip.
On a throwaway OpenRig (own home, port and tmux): adding a duplicated spec and launching it, a plan's real output, a launch beside a stopped
namesake, a removal with a fallback, `rig specs remove`.
