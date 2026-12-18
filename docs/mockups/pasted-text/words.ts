// The words the pasted block adds (docs/mockups/ledge-pasted-text.md §3), French and English, and the mockup's sample
// prompts. Every sample is invented: no real message, name or log.

export type Lang = 'fr' | 'en';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const WORDS = {
  fr: {
    label: (n: number) => `Collé · ${n} ${plural(n, 'ligne', 'lignes')}`,
    /** A paste the PC cut: the phone does not know how many lines it has. */
    labelCut: 'Collé', ariaCut: 'Texte collé',
    /** A prompt that is only a blank paste. */
    empty: 'Collé · vide', ariaEmpty: 'Texte collé, vide', tagEmpty: 'collé · vide',
    aria: (n: number) => `Texte collé, ${n} ${plural(n, 'ligne', 'lignes')}`,
    showAll: 'Tout afficher', fold: 'Replier',
    tag: (n: number) => `collé · ${n} ${plural(n, 'ligne', 'lignes')}`,
    more: (n: number) => `${n} ${plural(n, 'ligne', 'lignes')} de plus · espace déplier`
  },
  en: {
    label: (n: number) => `Pasted · ${n} ${plural(n, 'line', 'lines')}`,
    labelCut: 'Pasted', ariaCut: 'Pasted text',
    empty: 'Pasted · empty', ariaEmpty: 'Pasted text, empty', tagEmpty: 'pasted · empty',
    aria: (n: number) => `Pasted text, ${n} ${plural(n, 'line', 'lines')}`,
    showAll: 'Show all', fold: 'Fold',
    tag: (n: number) => `pasted · ${n} ${plural(n, 'line', 'lines')}`,
    more: (n: number) => `${n} more ${plural(n, 'line', 'lines')} · space unfolds`
  }
} as const;

/** A paste as Claude Code writes it in the transcript. */
const P = (text: string) => `<pasted_content id="4812">\n${text}\n</pasted_content id="4812">`;

const BUILD_ERROR = "Error: Cannot find module '@ledge/seal/box'\nRequire stack:\n- /w/ledge/apps/relay/dist/main.js";

const LOG = [
  '2026-12-18T08:41:02.114Z  relay  starting, node v22.13.0',
  '2026-12-18T08:41:02.120Z  relay  config: port 8787, push on, store postgres',
  '2026-12-18T08:41:02.311Z  db     connecting to postgres:5432',
  '2026-12-18T08:41:02.402Z  db     connected, schema 14',
  '2026-12-18T08:41:02.405Z  db     migration 15_device_names: start',
  '2026-12-18T08:41:02.477Z  db     migration 15_device_names: done (72 ms)',
  '2026-12-18T08:41:02.480Z  push   vapid keys loaded',
  '2026-12-18T08:41:02.483Z  http   listening on :8787',
  '2026-12-18T08:41:09.902Z  ws     open  device=d-41f0  pc=p-07a2',
  '2026-12-18T08:41:10.015Z  ws     open  device=d-9c33  pc=p-07a2',
  '2026-12-18T08:41:15.338Z  ws     route d-41f0 → p-07a2  1.2 kB',
  '2026-12-18T08:41:15.351Z  ws     route p-07a2 → d-41f0  3.8 kB',
  '2026-12-18T08:41:31.770Z  push   send d-9c33  201',
  '2026-12-18T08:42:02.004Z  ws     ping  2 open',
  '2026-12-18T08:42:44.519Z  ws     route d-41f0 → p-07a2  0.6 kB',
  '2026-12-18T08:42:44.601Z  ws     route p-07a2 → d-41f0  12.4 kB',
  '2026-12-18T08:43:02.005Z  ws     ping  2 open',
  '2026-12-18T08:43:20.118Z  ws     close device=d-9c33  1001',
  '2026-12-18T08:43:20.120Z  push   d-9c33 offline, queue on',
  '2026-12-18T08:43:51.882Z  push   send d-9c33  201',
  '2026-12-18T08:44:02.006Z  ws     ping  1 open',
  '2026-12-18T08:44:37.250Z  push   send d-9c33  410',
  '2026-12-18T08:44:37.251Z  push   d-9c33 subscription gone',
  '2026-12-18T08:44:37.252Z  db     delete subscription d-9c33',
  '2026-12-18T08:44:37.260Z  db     error: update or delete on table "subscriptions" violates foreign key',
  '2026-12-18T08:44:37.260Z  db       constraint "deliveries_subscription_fk" on table "deliveries"',
  '2026-12-18T08:44:37.261Z  push   retry in 30 s',
  '2026-12-18T08:45:02.007Z  ws     ping  1 open',
  '2026-12-18T08:45:07.262Z  push   send d-9c33  410',
  '2026-12-18T08:45:07.263Z  db     delete subscription d-9c33',
  '2026-12-18T08:45:07.270Z  db     error: update or delete on table "subscriptions" violates foreign key',
  '2026-12-18T08:45:07.271Z  push   retry in 60 s',
  '2026-12-18T08:46:02.008Z  ws     ping  1 open',
  '2026-12-18T08:46:07.272Z  push   giving up on d-9c33 after 3 tries'
].join('\n');

const TODAY = '{\n  "id": "d-41f0",\n  "name": "Pixel 9",\n  "lastSeen": "2026-12-18T08:42:44Z",\n  "push": true\n}';
const YESTERDAY = '{\n  "id": "d-41f0",\n  "label": "Pixel 9",\n  "last_seen": 1766047364,\n  "push": "yes"\n}';

export const SAMPLES = {
  fr: {
    short: `Ce message sort au build du relais, tu vois d'où il vient ?\n${P(BUILD_ERROR)}\nJe n'ai rien changé dans seal depuis hier.`,
    shortReply: "`@ledge/seal` n'exporte plus `./box` depuis son renommage en `./sealed` : le relais importe encore l'ancien chemin. Je corrige l'import ?",
    long: `Voilà le journal du conteneur depuis son démarrage :\n${P(LOG)}`,
    longReply: 'La suppression d\'un abonnement expiré échoue : `deliveries` le référence encore. Il faut supprimer ses livraisons d\'abord, dans la même transaction.',
    several: `Compare ces deux réponses de l'API, celle d'aujourd'hui :\n${P(TODAY)}\net celle d'hier :\n${P(YESTERDAY)}\nLaquelle respecte le schéma ?`,
    severalReply: "Celle d'aujourd'hui. Celle d'hier écrit `label` au lieu de `name`, une date en secondes et `push` en texte.",
    only: P("Notes — revue du relais, 16/12\n- Les jetons de session expirent après 30 jours.\n- Un appareil retiré perd l'accès au message suivant.\n- Les journaux sont gardés 7 jours, sans corps de message."),
    onlyReply: "Noté. Les journaux sont déjà gardés 7 jours ; les jetons expirent aujourd'hui après 90 jours. Je passe à 30 ?",
    blank: P('\n   \n'),
    blankReply: 'Le collage est arrivé vide : il ne contient que des lignes blanches. Tu peux le recoller ?',
    mila: P('Résumé de la réunion produit : priorités de janvier\n1. Le partage de session entre deux machines.\n2. Les captures dans le fil.'),
    milaTopic: 'Résumé de la réunion produit : priorités de janvier'
  },
  en: {
    short: `This comes out of the relay build, can you see where it comes from?\n${P(BUILD_ERROR)}\nI changed nothing in seal since yesterday.`,
    shortReply: '`@ledge/seal` no longer exports `./box` since it was renamed `./sealed`: the relay still imports the old path. Shall I fix the import?',
    long: `Here is the container's log since it started:\n${P(LOG)}`,
    longReply: 'Deleting an expired subscription fails: `deliveries` still refers to it. Its deliveries must be deleted first, in the same transaction.',
    several: `Compare these two API answers, today's:\n${P(TODAY)}\nand yesterday's:\n${P(YESTERDAY)}\nWhich one follows the schema?`,
    severalReply: "Today's. Yesterday's writes `label` instead of `name`, a date in seconds and `push` as text.",
    only: P('Notes — relay review, 12/16\n- Session tokens expire after 30 days.\n- A removed device loses access at the next message.\n- Logs are kept 7 days, with no message body.'),
    onlyReply: 'Noted. Logs are already kept 7 days; tokens expire after 90 days today. Shall I move it to 30?',
    blank: P('\n   \n'),
    blankReply: 'The paste arrived empty: it holds only blank lines. Can you paste it again?',
    mila: P('Product meeting summary: January priorities\n1. Sharing a session between two machines.\n2. Captures in the thread.'),
    milaTopic: 'Product meeting summary: January priorities'
  }
} as const;
