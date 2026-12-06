# openrig — the `ledge-dev` rig

This folder is the rig spec, not application code. Culture and the work rules are `CULTURE.md` (French). The seats are
`rig.yaml`: a lead, a UX/UI designer, two developers, a Codex reviewer. `cwd: ".."` is the repository root next to this
file, so the rig is launched from the checkout that holds the repo (`rig up openrig/rig.yaml`), not from a library copy.

## Rules

- Talk to the owner in French. Do not implement a visible screen (Desktop, the island, the phone, `ledge tui`) without
  a mockup in `docs/mockups/` that the owner approved. `CULTURE.md` is the source for how the seats hand work around.
- Seats start in the checkout the rig was launched from. Do not edit that checkout: the owner often has uncommitted
  work there. A change is a separate worktree.
- OpenRig writes Claude guidance into `CLAUDE.local.md` (gitignored) and may append a managed block to the root
  `AGENTS.md`. Never commit a `<!-- BEGIN OpenRig MANAGED BLOCK: … -->` block or `CLAUDE.local.md`.
- Product code, tests and the daemon live in the packages and apps. Their `AGENTS.md` files apply there, not this one.
