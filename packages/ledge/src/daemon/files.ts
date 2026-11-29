import type { FileChange } from '@ledge/protocol';

/** Native tracking (spec 2026-10-13 §3): the files an action touched, read from its input alone. */
export const DIFF_LINES = 80;

const str = (v: unknown): string | undefined => typeof v === 'string' ? v : undefined;
const cap = (lines: string[]): string => lines.length > DIFF_LINES ? [...lines.slice(0, DIFF_LINES), '…'].join('\n') : lines.join('\n');
const edit = (oldS: string, newS: string): string[] => [...oldS.split('\n').map(l => `- ${l}`), ...newS.split('\n').map(l => `+ ${l}`)];

/** Codex's patch format: one `*** Add/Update/Delete File:` header per file, its hunk lines until the next header. */
function fromPatch(patch: string): FileChange[] {
  const out: FileChange[] = [];
  let cur: { file: FileChange; lines: string[] } | null = null;
  const flush = () => { if (cur) { if (cur.lines.length) cur.file.diff = cap(cur.lines); out.push(cur.file); cur = null; } };
  for (const line of patch.split('\n')) {
    const m = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if (m) { flush(); cur = { file: { path: m[2]!.trim(), change: m[1] === 'Add' ? 'add' : m[1] === 'Update' ? 'edit' : 'delete' }, lines: [] }; continue; }
    const mv = /^\*\*\* Move to: (.+)$/.exec(line);
    if (mv) { if (cur && cur.file.change === 'edit') { cur.file.from = cur.file.path; cur.file.path = mv[1]!.trim(); } continue; }
    if (/^\*\*\* (Begin|End) Patch/.test(line)) continue;
    if (cur && cur.file.change !== 'delete') cur.lines.push(line);
  }
  flush();
  return out;
}

/** The full edit diff an Antigravity CLI `PreToolUse` carries, for a tall edit dialog whose pane diff was cut.
 *  Returns undefined when a string reached `inputMax` (possibly truncated by `trimInput`), so a partial edit is never shown as whole. */
export function agyHookEdit(tool: string | undefined, input: Record<string, unknown> | undefined, inputMax: number): { path: string; body: string } | undefined {
  if (!tool || !input) return undefined;
  const path = str(input.Path)?.trim();
  if (!path) return undefined;
  if (tool === 'edit_file') {
    const oldS = str(input.Target) ?? '';
    const newS = str(input.Replacement) ?? '';
    if (oldS.length >= inputMax || newS.length >= inputMax) return undefined;
    return { path, body: edit(oldS, newS).join('\n') };
  }
  if (tool === 'write_file') {
    const content = str(input.Content);
    if (content === undefined || content.length >= inputMax) return undefined;
    return { path, body: content.split('\n').map(l => `+ ${l}`).join('\n') };
  }
  return undefined;
}

export function filesOf(tool: string | undefined, input: Record<string, unknown> | undefined): FileChange[] {
  if (!tool || !input) return [];
  const path = str(input.file_path) ?? str(input.notebook_path);
  switch (tool) {
    case 'edit_file': { const p = str(input.Path); return p ? [{ path: p, change: 'edit', diff: cap(edit(str(input.Target) ?? '', str(input.Replacement) ?? '')) }] : []; }
    case 'write_file': {
      const p = str(input.Path); const content = str(input.Content);
      return p ? [{ path: p, change: 'write', ...(content !== undefined ? { diff: cap(content.split('\n').map(l => `+ ${l}`)) } : {}) }] : [];
    }
    case 'Write': return path ? [{ path, change: 'write', ...(str(input.content) !== undefined ? { diff: cap(str(input.content)!.split('\n').map(l => `+ ${l}`)) } : {}) }] : [];
    case 'Edit': return path ? [{ path, change: 'edit', diff: cap(edit(str(input.old_string) ?? '', str(input.new_string) ?? '')) }] : [];
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? input.edits as Array<Record<string, unknown>> : [];
      return path ? [{ path, change: 'edit', diff: cap(edits.flatMap(e => edit(str(e.old_string) ?? '', str(e.new_string) ?? ''))) }] : [];
    }
    case 'NotebookEdit': return path ? [{ path, change: 'edit' }] : [];
    // OMP (lower case): `write` names the path and the content; a finished `edit` names the path and the diff OMP reports (`- old` / `+ new`, its line numbers dropped).
    case 'write': { const p = str(input.path); return p && path === undefined ? [{ path: p, change: 'write', ...(str(input.content) !== undefined ? { diff: cap(str(input.content)!.split('\n').map(l => `+ ${l}`)) } : {}) }] : []; }
    case 'edit': {
      const p = str(input.path); const diff = str(input.diff);
      if (!p || path !== undefined) return [];
      const lines = (diff ?? '').split('\n').filter(l => l[0] === '+' || l[0] === '-').map(l => `${l[0]} ${l.slice(1).replace(/^\d+\|/, '')}`);
      return [{ path: p, change: 'edit', ...(lines.length ? { diff: cap(lines) } : {}) }];
    }
    case 'apply_patch': return fromPatch(str(input.patch) ?? str(input.input) ?? '');
    case 'shell': case 'Bash': {
      // Codex may run apply_patch through its shell: `command` is then ['apply_patch', '<patch>'].
      const cmd = Array.isArray(input.command) ? input.command.map(String) : [];
      return cmd[0] === 'apply_patch' && cmd[1] ? fromPatch(cmd[1]) : [];
    }
    default: return [];
  }
}
