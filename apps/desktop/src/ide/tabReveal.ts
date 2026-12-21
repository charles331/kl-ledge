import type { DockviewApi } from 'dockview-react';

/** The scroll offset that shows a tab of `size` at `start` whole in a strip `client` wide scrolled to `scroll`: unchanged when it
 *  already is, else the least move that brings it in (its start, when it is wider than the strip). */
export function revealOffset(start: number, size: number, scroll: number, client: number): number {
  if (start < scroll || size >= client) return start;
  if (start + size > scroll + client) return start + size - client;
  return scroll;
}

/** Scrolls a group's tab strip so its tab in front is whole (#167, decision D4). dockview scrolls only when a tab is activated, and
 *  only by the tab's start: the strip shrinking afterwards (the overflow's « ⌄ N » appearing, a narrower group) left it cut at the
 *  edge. Not while the pointer is over the strip: a hovered pill widens by its ×, and the strip must not slide under the mouse. */
export function revealActiveTab(list: HTMLElement): void {
  if (list.closest('.dv-tabs-and-actions-container')?.matches(':hover')) return;
  const tab = list.querySelector<HTMLElement>('.dv-tab.dv-active-tab');
  if (!tab) return;
  // Measured on screen, not by offsetLeft: the strip is not the tab's offset parent.
  const t = tab.getBoundingClientRect(), l = list.getBoundingClientRect();
  const next = revealOffset(t.left - l.left - list.clientLeft + list.scrollLeft, t.width, list.scrollLeft, list.clientWidth);
  if (next !== list.scrollLeft) list.scrollLeft = next;
}

/** Keeps every group's tab in front whole, in the main window as in a detached one: on activation, on layout changes, on any
 *  resize of a strip, and when the pointer leaves a strip. Returns its disposer. */
export function keepActiveTabsInView(api: DockviewApi): () => void {
  const watched = new Map<HTMLElement, () => void>();
  const pending = new Set<HTMLElement>();
  let frame = 0;
  const flush = () => { frame = 0; for (const list of pending) if (list.isConnected) revealActiveTab(list); pending.clear(); };
  const schedule = (list: HTMLElement) => {
    pending.add(list);
    if (!frame) frame = requestAnimationFrame(flush);
  };
  // Every watched strip is rechecked on any resize: cheap, and it does not rely on the observer's entries.
  const resized = new ResizeObserver(() => { for (const list of watched.keys()) schedule(list); });
  const scan = () => {
    const lists = new Set<HTMLElement>();
    for (const g of api.groups) {
      const list = g.element.querySelector<HTMLElement>('.dv-tabs-container');
      if (list) lists.add(list);
    }
    for (const [list, off] of watched) if (!lists.has(list)) { off(); watched.delete(list); }
    for (const list of lists) {
      if (!watched.has(list)) {
        const header = list.closest<HTMLElement>('.dv-tabs-and-actions-container') ?? list;
        const leave = () => schedule(list);
        header.addEventListener('pointerleave', leave);
        resized.observe(list);
        watched.set(list, () => { header.removeEventListener('pointerleave', leave); resized.unobserve(list); });
      }
      schedule(list);
    }
  };
  const subs = [api.onDidActivePanelChange(scan), api.onDidLayoutChange(scan), api.onDidAddGroup(scan), api.onDidRemoveGroup(scan)];
  scan();
  return () => {
    for (const s of subs) s.dispose();
    for (const off of watched.values()) off();
    watched.clear();
    resized.disconnect();
    if (frame) cancelAnimationFrame(frame);
  };
}
