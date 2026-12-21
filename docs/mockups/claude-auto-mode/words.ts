// The words « Yes, and switch to auto mode » adds to every surface (docs/mockups/ledge-claude-auto-mode.md §4), French and
// English. The existing words (« Autoriser », « Toujours autoriser dans ce projet »…) stay those of each app's catalogue.

export type Lang = 'fr' | 'en';

export const AUTO = {
  fr: {
    /** Desktop's button, the phone's button. */
    button: 'Autoriser et passer en mode auto',
    /** The island and the TUI: short, the explanation is in the title (island) or the toast (TUI). */
    short: 'Mode auto',
    /** What it grants: Desktop's and the island's title, the line under the phone's buttons. */
    grants: (name: string) => `Autorise cette demande et passe toute la session de ${name} en mode auto : Claude Code décidera seul des demandes suivantes, commandes comprises. Ledge ne vous les présentera plus.`,
    /** Desktop: the line under the card's buttons, always shown with the button (no hover needed to know what it does). */
    note: (name: string) => `Mode auto : Claude Code décidera seul des prochaines demandes de ${name}, commandes comprises. Ledge ne vous les présentera plus.`,
    /** The phone says « tu ». */
    grantsPhone: (name: string) => `Autorise cette demande et passe toute la session de ${name} en mode auto : Claude Code décidera seul des demandes suivantes. Ledge ne te les présentera plus.`,
    /** The phone's result screen, under « Autorisation prise en compte ». */
    result: (name: string) => `${name} est maintenant en mode auto : Claude Code décidera seul de ses prochaines demandes, qui ne passeront plus par Ledge.`,
    /** The TUI: the key's label, and its line under the request's keys. */
    tuiNote: (name: string) => `M : Claude Code décidera seul des prochaines demandes de ${name}, commandes comprises. Ledge ne les verra plus.`,
    tuiDecided: 'autorisé · mode auto',
    /** The decision on the person's side of the thread, and the TUI's toast. */
    decided: 'Autorisé · mode auto',
    toast: (name: string) => `✓ ${name} : autorisé, session en mode auto`
  },
  en: {
    button: 'Allow and switch to auto mode',
    short: 'Auto mode',
    grants: (name: string) => `Allows this request and switches ${name}’s whole session to auto mode: Claude Code will decide the next requests on its own, commands included. Ledge will no longer show them to you.`,
    note: (name: string) => `Auto mode: Claude Code will decide ${name}’s next requests on its own, commands included. Ledge will no longer show them to you.`,
    grantsPhone: (name: string) => `Allows this request and switches ${name}’s whole session to auto mode: Claude Code will decide the next requests on its own. Ledge will no longer show them to you.`,
    result: (name: string) => `${name} is now in auto mode: Claude Code will decide its next requests on its own; they will no longer go through Ledge.`,
    tuiNote: (name: string) => `M: Claude Code will decide ${name}’s next requests on its own, commands included. Ledge will no longer see them.`,
    tuiDecided: 'allowed · auto mode',
    decided: 'Allowed · auto mode',
    toast: (name: string) => `✓ ${name}: allowed, session in auto mode`
  }
} as const;
