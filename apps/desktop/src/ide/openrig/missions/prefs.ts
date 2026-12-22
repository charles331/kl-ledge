import { isRecord, readJson, writeJson } from '../../../state/storage';

/** « Masquer les livrées », remembered per machine (docs/mockups/ledge-openrig-board-archive.md §1, Guillaume (a)): machine → on. */
const HIDE_KEY = 'desktop.missions.hideDelivered';

export function hiddenOn(machine: string): boolean {
  const all = readJson(HIDE_KEY);
  return isRecord(all) && all[machine] === true;
}

export function setHiddenOn(machine: string, on: boolean): void {
  const all = readJson(HIDE_KEY);
  const next: Record<string, unknown> = isRecord(all) ? { ...all } : {};
  if (on) next[machine] = true; else delete next[machine];
  writeJson(HIDE_KEY, next);
}
