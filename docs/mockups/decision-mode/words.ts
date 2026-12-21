// The words issue #64 adds to Desktop (docs/mockups/ledge-decision-mode.md §5), French and English. The words that exist
// already (« Autorisé », « Refusé », « Lire le plan »…) are taken from the app's catalogue where the card reuses them.

export type Lang = 'fr' | 'en';
export type Mode = 'manual' | 'edits' | 'plan' | 'auto' | 'bypass' | 'dontAsk';
export type Verdict = 'accept' | 'always' | 'deny' | 'denyByClose' | 'unknown' | 'toAuto';
export type Scope = 'once' | 'project' | 'edits' | 'session' | 'toAuto';

export const W = {
  fr: {
    verdict: { accept: 'Autorisé', always: 'Toujours autorisé', deny: 'Refusé', denyByClose: 'Refusé par la fermeture', unknown: 'Répondu dans le terminal', toAuto: 'Autorisé · mode auto' } as Record<Verdict, string>,
    what: { command: 'une commande', edit: 'une modification', action: 'une action' },
    fromPc: 'depuis ce PC', fromDevice: (name: string) => `depuis ${name}`, inTerminal: 'dans le terminal',
    showAll: 'Tout voir', fold: 'Replier', result: 'Voir le résultat',
    scope: {
      once: 'Une fois', project: 'Dans ce projet : aussi pour ses prochaines sessions',
      edits: (n: string) => `Pour cette session : ${n} ne redemandera pas pour les modifications`,
      session: (n: string) => `Pour cette session : ${n} ne redemandera pas`,
      toAuto: (n: string) => `Toute la session de ${n} est passée en mode auto`
    },
    note: (n: string) => `Votre note, lue par ${n}`,
    plan: { approved: 'Plan approuvé', approvedAuto: 'Plan approuvé · mode automatique', revise: 'Plan à revoir', read: 'Lire le plan' },
    mode: {
      name: { manual: 'Manuel', edits: 'Modifications auto', plan: 'Plan', auto: 'Auto', bypass: 'Sans contrôle', dontAsk: 'Sans demande' } as Record<Mode, string>,
      line: { manual: 'Demande avant chaque écriture et chaque commande.', edits: 'Écrit les fichiers sans demander, demande avant les commandes.', plan: 'Lit et propose un plan. N’écrit rien avant votre accord.', auto: 'Décide seul, ne demande presque plus rien.', bypass: 'Exécute tout sans rien demander : rien n’est vérifié.', dontAsk: 'Refuse tout ce qui n’est pas déjà autorisé, sans demander.' } as Record<Mode, string>,
      chipTitle: (n: string) => `Mode de ${n} : cliquez pour le changer`,
      readOnly: (tool: string) => `Le mode de ${tool} se change dans son terminal.`,
      listLabel: 'Mode de l’agent',
      changed: (mode: string) => `Mode passé à ${mode}`,
      confirmTitle: (n: string) => `Passer ${n} en mode auto ?`,
      confirmBody: (n: string) => `Claude Code décidera seul des prochaines demandes de ${n}, commandes comprises. Ledge ne vous les présentera plus.`,
      confirm: 'Passer en mode auto', cancel: 'Annuler',
      failed: (n: string, mode: string) => `Le mode de ${n} n’a pas changé : son terminal affiche toujours ${mode}.`
    }
  },
  en: {
    verdict: { accept: 'Allowed', always: 'Always allowed', deny: 'Denied', denyByClose: 'Denied by closing', unknown: 'Answered in the terminal', toAuto: 'Allowed · auto mode' } as Record<Verdict, string>,
    what: { command: 'a command', edit: 'an edit', action: 'an action' },
    fromPc: 'from this PC', fromDevice: (name: string) => `from ${name}`, inTerminal: 'in the terminal',
    showAll: 'Show all', fold: 'Fold', result: 'See the result',
    scope: {
      once: 'Once', project: 'In this project: for its next sessions too',
      edits: (n: string) => `For this session: ${n} will not ask again for edits`,
      session: (n: string) => `For this session: ${n} will not ask again`,
      toAuto: (n: string) => `${n}’s whole session switched to auto mode`
    },
    note: (n: string) => `Your note, read by ${n}`,
    plan: { approved: 'Plan approved', approvedAuto: 'Plan approved · auto mode', revise: 'Plan to revise', read: 'Read the plan' },
    mode: {
      name: { manual: 'Manual', edits: 'Auto edits', plan: 'Plan', auto: 'Auto', bypass: 'No checks', dontAsk: 'Don’t ask' } as Record<Mode, string>,
      line: { manual: 'Asks before every write and every command.', edits: 'Writes files without asking, asks before commands.', plan: 'Reads and proposes a plan. Writes nothing before your go.', auto: 'Decides on its own, hardly asks anything.', bypass: 'Runs everything without asking: nothing is checked.', dontAsk: 'Denies anything not already allowed, without asking.' } as Record<Mode, string>,
      chipTitle: (n: string) => `${n}’s mode: click to change it`,
      readOnly: (tool: string) => `${tool}’s mode is changed in its terminal.`,
      listLabel: 'Agent mode',
      changed: (mode: string) => `Mode switched to ${mode}`,
      confirmTitle: (n: string) => `Switch ${n} to auto mode?`,
      confirmBody: (n: string) => `Claude Code will decide ${n}’s next requests on its own, commands included. Ledge will no longer show them to you.`,
      confirm: 'Switch to auto mode', cancel: 'Cancel',
      failed: (n: string, mode: string) => `${n}’s mode did not change: its terminal still shows ${mode}.`
    }
  }
} as const;

export const lang = (): Lang => { try { return localStorage.getItem('desktop.lang') === 'en' ? 'en' : 'fr'; } catch { return 'fr'; } };
