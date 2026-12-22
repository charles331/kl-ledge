/** The texts the archive adds to the Missions board, French and English (docs/mockups/ledge-openrig-board-archive.md). */
export type Delay = '12h' | '1d' | '3d' | '7d';
export const DELAYS: readonly Delay[] = ['12h', '1d', '3d', '7d'];
export const DELAY_MS: Record<Delay, number> = { '12h': 12 * 3_600_000, '1d': 24 * 3_600_000, '3d': 72 * 3_600_000, '7d': 168 * 3_600_000 };

export const WORDS = {
  fr: {
    archive: 'Archives',
    title: 'Archives',
    sub: (n: number) => `${n} ${n > 1 ? 'tâches sorties' : 'tâche sortie'} de Livré`,
    back: '← Tableau',
    after: 'Archiver après',
    delays: { '12h': '12 heures', '1d': '1 jour', '3d': '3 jours', '7d': '1 semaine' } as Record<Delay, string>,
    afterHint: 'Une tâche livrée quitte la colonne Livré après ce délai. Rien n’est effacé dans OpenRig.',
    today: 'Aujourd’hui', yesterday: 'Hier',
    older: 'Plus anciennes',
    empty: 'Rien aux archives pour l’instant.',
    noMatch: 'Aucune tâche archivée ne correspond.',
    listLabel: 'Tâches archivées'
  },
  en: {
    archive: 'Archive',
    title: 'Archive',
    sub: (n: number) => `${n} ${n > 1 ? 'tasks' : 'task'} out of Delivered`,
    back: '← Board',
    after: 'Archive after',
    delays: { '12h': '12 hours', '1d': '1 day', '3d': '3 days', '7d': '1 week' } as Record<Delay, string>,
    afterHint: 'A delivered task leaves the Delivered column after this delay. Nothing is erased in OpenRig.',
    today: 'Today', yesterday: 'Yesterday',
    older: 'Older',
    empty: 'Nothing archived yet.',
    noMatch: 'No archived task matches.',
    listLabel: 'Archived tasks'
  }
};
