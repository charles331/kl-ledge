/** The texts the auto-mode refusal adds to the Missions board, French and English (docs/mockups/ledge-openrig-auto-denied.md).
 *  « Le mode auto a refusé » and « Raison : » are the session thread's (`autoDenied` in apps/desktop/src/i18n). */
export const WORDS = {
  fr: {
    mark: 'mode auto',
    markTitle: 'Levée par Ledge : le mode auto de Claude Code a refusé une action, et le siège attend.',
    refused: 'Le mode auto a refusé',
    reason: (r: string) => `Raison : ${r}`,
    noAsk: (who: string) => `${who} ne t’a rien demandé : son tour s’est arrêté sur ce refus, et sa tâche n’a pas avancé depuis.`,
    open: (who: string) => `Ouvrir la session de ${who}`,
    openNote: 'Son terminal : tu y accordes l’action, ou tu lui dis de faire autrement.',
    noSession: (who: string, sayNow: string) => `Ledge ne voit pas la session de ${who} sur cette machine. Écris-lui ci-dessous : « ${sayNow} » tape ton message dans son terminal.`,
    more: (n: number) => `+${n} ${n > 1 ? 'autres refus' : 'autre refus'} avant`,
    less: 'Masquer les refus d’avant',
    mockOpen: 'Maquette : ici, Ledge ouvre la session du siège dans un onglet.'
  },
  en: {
    mark: 'auto mode',
    markTitle: 'Raised by Ledge: Claude Code’s auto mode refused an action, and the seat is waiting.',
    refused: 'Auto mode refused',
    reason: (r: string) => `Reason: ${r}`,
    noAsk: (who: string) => `${who} asked you nothing: its turn stopped on this refusal, and its task hasn’t moved since.`,
    open: (who: string) => `Open ${who}’s session`,
    openNote: 'Its terminal: allow the action there, or tell it to do otherwise.',
    noSession: (who: string, sayNow: string) => `Ledge doesn’t see ${who}’s session on this machine. Write to it below: « ${sayNow} » types your message into its terminal.`,
    more: (n: number) => `+${n} earlier ${n > 1 ? 'refusals' : 'refusal'}`,
    less: 'Hide earlier refusals',
    mockOpen: 'Mockup: here, Ledge opens the seat’s session in a tab.'
  }
};
