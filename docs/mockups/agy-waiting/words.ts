// The words « agy waits, answer in the terminal » adds to every surface, French and English. Every other word is the app's own
// catalogue. Desktop and `ledge tui` say « vous », the phone and the island « tu ».
// `n` is never 0: a command agy does not shorten keeps today's card. No `msg` from agy: the « agy says » block and the question's
// line are left out, and a question's note is `unsaid`.
export type Lang = 'fr' | 'en';
export const HIDDEN = 26;
export const W = {
  fr: {
    openTerminal: 'Ouvrir le terminal', deny: 'Refuser',
    says: 'agy annonce',
    hidden: (n: number) => `⋯ ${n} ${n === 1 ? 'ligne cachée' : 'lignes cachées'}`,
    desktop: {
      permission: 'Ledge n’a pas pu lire toute la demande. Répondez dans le terminal.',
      question: 'Ledge n’a pas pu lire les réponses proposées. Répondez dans le terminal.',
      unsaid: 'Ledge n’a pas pu lire la question. Répondez dans le terminal.',
      cut: (n: number) => `agy cache ${n} ${n === 1 ? 'ligne' : 'lignes'} de cette commande. Lisez-la en entier dans le terminal avant de l’autoriser.`,
      reply: 'Répondez dans le terminal.', waits: (n: string) => `${n} attend votre accord.`,
      hide: 'Masquer cette alerte', hideTitle: 'agy signale parfois une attente à tort. Si son terminal ne demande rien, masquez cette alerte : la prochaine s’affichera.'
    },
    phone: {
      permissionTitle: (n: string) => `${n} attend ton accord`, questionTitle: (n: string) => `${n} te pose une question`,
      permission: 'Ledge n’a pas pu lire toute la demande. Réponds dans le terminal.',
      question: 'Ledge n’a pas pu lire les réponses proposées. Réponds dans le terminal.',
      unsaid: 'Ledge n’a pas pu lire la question. Réponds dans le terminal.',
      cut: (n: number) => `agy cache ${n} ${n === 1 ? 'ligne' : 'lignes'} de cette commande. Lis-la en entier dans le terminal avant de l’autoriser.`,
      canType: 'Dans le terminal, touche « Prendre la main » pour répondre d’ici.',
      canRead: 'D’ici, le terminal est en lecture seule. Réponds sur le PC, ou active « Taper dans les terminaux depuis un appareil lié » sur le PC, dans Accès mobile.',
      noTerminal: 'Ce PC ne montre pas ses terminaux ici. Réponds sur le PC.',
      /** An unread request open when it ends: agy does not say whether it was answered. Every other request keeps `copy.gone`. */
      ended: 'Cette demande n’attend plus.', endedBody: 'Aucune nouvelle décision n’a été envoyée.',
      /** The notification's title when an unread request ends, in place of « Nova · traitée »; no body. */
      pushEnded: (name: string) => `${name} · n’attend plus`,
      push: 'attend ton accord dans le terminal', pushQuestion: 'te pose une question dans le terminal'
    },
    island: {
      permissionSay: 'attend ton accord',
      permission: 'Ledge n’a pas pu lire toute la demande. Réponds dans le terminal.',
      question: 'Ledge n’a pas pu lire les réponses proposées. Réponds dans le terminal.',
      unsaid: 'Ledge n’a pas pu lire la question. Réponds dans le terminal.',
      cut: (n: number) => `agy cache ${n} ${n === 1 ? 'ligne' : 'lignes'}. Lis-la en entier dans le terminal avant de l’autoriser.`
    },
    tui: {
      waits: (n: string) => `${n} attend votre accord`, asks: (n: string) => `${n} vous pose une question`,
      permission: 'Ledge n’a pas pu lire toute la demande. Répondez dans le terminal.',
      question: 'Ledge n’a pas pu lire les réponses proposées. Répondez dans le terminal.',
      unsaid: 'Ledge n’a pas pu lire la question. Répondez dans le terminal.',
      cut: (n: number) => `agy cache ${n} ${n === 1 ? 'ligne' : 'lignes'} de cette commande. Lisez-la en entier dans le terminal avant de l’autoriser.`,
      hide: 'Masquer', toast: (n: string) => `Répondez à ${n} dans son terminal : a pour l’ouvrir.`
    }
  },
  en: {
    openTerminal: 'Open the terminal', deny: 'Deny',
    says: 'agy says',
    hidden: (n: number) => `⋯ ${n} hidden ${n === 1 ? 'line' : 'lines'}`,
    desktop: {
      permission: 'Ledge could not read the whole request. Answer in the terminal.',
      question: 'Ledge could not read the suggested answers. Answer in the terminal.',
      unsaid: 'Ledge could not read the question. Answer in the terminal.',
      cut: (n: number) => `agy hides ${n} ${n === 1 ? 'line' : 'lines'} of this command. Read all of it in the terminal before you allow it.`,
      reply: 'Answer in the terminal.', waits: (n: string) => `${n} needs your approval.`,
      hide: 'Hide this alert', hideTitle: 'agy sometimes says it is waiting when it is not. If its terminal asks nothing, hide this alert: the next one will show.'
    },
    phone: {
      permissionTitle: (n: string) => `${n} needs your approval`, questionTitle: (n: string) => `${n} asks you a question`,
      permission: 'Ledge could not read the whole request. Answer in the terminal.',
      question: 'Ledge could not read the suggested answers. Answer in the terminal.',
      unsaid: 'Ledge could not read the question. Answer in the terminal.',
      cut: (n: number) => `agy hides ${n} ${n === 1 ? 'line' : 'lines'} of this command. Read all of it in the terminal before you allow it.`,
      canType: 'In the terminal, tap “Take over” to answer from here.',
      canRead: 'From here, the terminal is read-only. Answer on the PC, or turn on typing from a linked device on the PC, in Mobile access.',
      noTerminal: 'This PC does not show its terminals here. Answer on the PC.',
      ended: 'This request is no longer waiting.', endedBody: 'No new decision was sent.',
      pushEnded: (name: string) => `${name} · no longer waiting`,
      push: 'needs your approval in the terminal', pushQuestion: 'asks you a question in the terminal'
    },
    island: {
      permissionSay: 'needs your approval',
      permission: 'Ledge could not read the whole request. Answer in the terminal.',
      question: 'Ledge could not read the suggested answers. Answer in the terminal.',
      unsaid: 'Ledge could not read the question. Answer in the terminal.',
      cut: (n: number) => `agy hides ${n} ${n === 1 ? 'line' : 'lines'}. Read all of it in the terminal before you allow it.`
    },
    tui: {
      waits: (n: string) => `${n} needs your approval`, asks: (n: string) => `${n} asks you a question`,
      permission: 'Ledge could not read the whole request. Answer in the terminal.',
      question: 'Ledge could not read the suggested answers. Answer in the terminal.',
      unsaid: 'Ledge could not read the question. Answer in the terminal.',
      cut: (n: number) => `agy hides ${n} ${n === 1 ? 'line' : 'lines'} of this command. Read all of it in the terminal before you allow it.`,
      hide: 'Hide', toast: (n: string) => `Answer ${n} in its terminal: a opens it.`
    }
  }
} as const;

/** What agy shows, cut from the captures of 2026-12-26 (agy 1.6.4), and what it says on OSC 7501 (`msg`). */
export const MCP_SAYS = 'Approve McpTool: google-search-console/get_capabilities';
export const question = (l: Lang) => (l === 'fr' ? 'Thé ou café ?' : 'Tea or coffee?');
export const CUT = ['date +%Y', 'echo ligne 1', 'echo ligne 2', 'echo ligne 3'];
