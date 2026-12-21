import embedded from 'virtual:whats-up';
import type { WhatsUpRelease } from './manifest';

/** The « What's up ? » releases this build embeds (scripts/whats-up-assets.ts, D5), newest first; none when docs/whats-up has none. */
export const WHATS_UP_RELEASES: readonly WhatsUpRelease[] = embedded;
