/**
 * A Codex pane as `tmux capture-pane -e` gives it, for the plain fixtures: the input box's mark bold and its placeholder dim,
 * as codex-cli 0.173 draws them (#85). A draft or a paste stays in normal intensity.
 */
export const styledCodex = (pane: string): string =>
  pane.replace(/^› (Ask Codex to do anything)$/gm, '\x1b[1m›\x1b[0m \x1b[2m$1\x1b[0m').replace(/^›(?=\s|$)/gm, '\x1b[1m›\x1b[0m');
