import { useSyncExternalStore } from 'react';
import type { WhatsNewView } from '../update/whatsNewView';
import type { WhatsUpShow } from './seen';

/** The « What's up ? » page on screen: what it shows, whether it came at start-up (its close may mark the version seen, D2), and
 *  the release notes its « Notes de version » opens (D1: at start-up they no longer open on their own). */
export interface WhatsUpView { show: WhatsUpShow; startup: boolean; notes: WhatsNewView }

let shown: WhatsUpView | null = null;
const listeners = new Set<() => void>();
const put = (v: WhatsUpView | null) => { shown = v; for (const fn of [...listeners]) fn(); };

export const openWhatsUp = (v: WhatsUpView): void => put(v);
export const closeWhatsUp = (): void => put(null);
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useWhatsUp = (): WhatsUpView | null => useSyncExternalStore(subscribe, () => shown, () => shown);
