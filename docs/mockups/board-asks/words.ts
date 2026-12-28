/** The texts this complement adds to the Missions board, French and English (docs/mockups/ledge-openrig-board-asks.md). The board's own
 *  words (« Autorisation requise », « Détails », « en direct », « hors ligne ») stay those of apps/desktop/src/i18n. */
export const WORDS = {
  fr: {
    // 1. An « Autorisation » the agent wrote itself, with its own choices.
    written: (who: string) => `${who} décrit l’action en ses propres mots : il n’y a pas de commande exacte. Lis le détail avant de répondre.`,
    // 2–3. Several asks on one mission.
    count: (i: number, n: number) => `${i} sur ${n}`,
    countTitle: (n: number) => `${n} demandes t’attendent sur cette mission. La carte et le panneau montrent la même.`,
    nav: (i: number, n: number) => `Demande ${i} sur ${n}`,
    oldest: 'la plus ancienne',
    prev: 'Demande précédente', next: 'Demande suivante',
    afterSent: (who: string) => `Réponse envoyée à ${who}. Voici la suivante.`,
    // 4. The ask's own number, and what it cites.
    number: 'Numéro de la demande',
    cites: 'Elle cite',
    copy: 'Copier', copied: 'Copié',
    // 5. When the board was last read.
    readAt: (t: string) => `en direct · lu à ${t}`,
    readPartial: (t: string) => `lecture partielle · dernière lecture complète à ${t}`,
    readOffline: (t: string) => `hors ligne · dernière lecture à ${t}`,
    readPartialNone: 'lecture partielle · pas encore de lecture complète',
    readTitle: 'Ledge relit le tableau toutes les 15 secondes et à chaque changement dans OpenRig.',
    partialTitle: 'OpenRig répond lentement : les dernières lectures n’ont pas tout rapporté. Ce qui n’a pas été relu reste affiché.',
    // 6. An ask that may already be settled.
    maybe: 'peut-être réglée',
    maybeTitle: (t: string) => `Pas revue depuis ${t} : elle a peut-être été réglée ou close entre-temps.`,
    maybeNote: (t: string) => `Peut-être déjà réglée : OpenRig n’a pas pu tout relire depuis ${t}. Tu peux répondre ; si elle l’était, Ledge te le dira.`,
    maybeCount: (k: number) => `dont ${k} peut-être ${k > 1 ? 'réglées' : 'réglée'}`,
    mockOpen: 'Maquette : ici, Ledge ouvre la session du siège dans un onglet.'
  },
  en: {
    written: (who: string) => `${who} describes the action in its own words: there is no exact command. Read the details before you answer.`,
    count: (i: number, n: number) => `${i} of ${n}`,
    countTitle: (n: number) => `${n} requests wait for you on this mission. The card and the panel show the same one.`,
    nav: (i: number, n: number) => `Request ${i} of ${n}`,
    oldest: 'the oldest',
    prev: 'Previous request', next: 'Next request',
    afterSent: (who: string) => `Answer sent to ${who}. Here is the next one.`,
    number: 'Request number',
    cites: 'It cites',
    copy: 'Copy', copied: 'Copied',
    readAt: (t: string) => `live · read at ${t}`,
    readPartial: (t: string) => `partial read · last full read at ${t}`,
    readOffline: (t: string) => `offline · last read at ${t}`,
    readPartialNone: 'partial read · no full read yet',
    readTitle: 'Ledge reads the board again every 15 seconds and whenever something changes in OpenRig.',
    partialTitle: 'OpenRig is answering slowly: the last reads did not bring everything back. What was not read again stays on screen.',
    maybe: 'maybe settled',
    maybeTitle: (t: string) => `Not seen again since ${t}: it may have been settled or closed since.`,
    maybeNote: (t: string) => `Maybe already settled: OpenRig could not read everything again since ${t}. You can answer; if it was, Ledge will tell you.`,
    maybeCount: (k: number) => `${k} maybe settled`,
    mockOpen: 'Mockup: here, Ledge opens the seat’s session in a tab.'
  }
};
