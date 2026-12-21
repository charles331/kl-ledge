// Mockup: « Autoriser et passer en mode auto » on the phone and in `ledge tui` (docs/mockups/ledge-claude-auto-mode.md).
// The phone screens are the mobile app's real header, request card parts, DecisionFooter and copy; the build puts this
// mockup's button and line (./PhoneAuto.tsx) into DecisionFooter. The TUI figures are its lines as it would draw them.
import type { JSX, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { copy, lang as phoneLang } from '../../../apps/mobile/src/copy';
import type { InboxItem } from '../../../apps/mobile/src/model/requests';
import { DecisionFooter } from '../../../apps/mobile/src/screens/DecisionFooter';
import { Badge } from '../../../apps/mobile/src/ui/Badge';
import { Command } from '../../../apps/mobile/src/ui/Command';
import { BackHeader } from '../../../apps/mobile/src/ui/Header';
import { MobileBot } from '../../../apps/mobile/src/ui/MobileBot';
import { Icon } from '../../../apps/mobile/src/ui/icons';
import { DetailHeader, kitButtonClass } from '../../../apps/mobile/src/ui/kit/Controls';
import { Pill } from '../../../apps/mobile/src/ui/kit/marks';
import { AUTO, type Lang } from '../claude-auto-mode/words';
import { Gauge } from './PhoneAuto';

type Theme = 'dark' | 'light';
const q = new URLSearchParams(location.search);
const lang: Lang = phoneLang === 'en' ? 'en' : 'fr';
const theme: Theme = q.get('theme') === 'light' ? 'light' : 'dark';
const only = q.get('only');
const fr = lang === 'fr';
const A = AUTO[lang];

/* ───────────── The phone ───────────── */

type Item = InboxItem & { autoMode?: true };
const base = { key: 'k', filter: 'permission', tool: 'claude', repo: 'ledge', since: new Date(Date.now() - 60_000).toISOString(), risk: 'low', riskReason: null } as const;
const REX: Item = { ...base, sessionId: 'rex', kind: 'permission', botName: 'Rex', branch: 'fix/relay-push', pendingTool: 'Bash', autoMode: true,
  task: fr ? 'Relancer les notifications perdues' : 'Retry the lost notifications', text: 'pnpm --filter @paradow/ledge-relay test -- push' } as unknown as Item;
const MILA: Item = { ...base, sessionId: 'mila', kind: 'permission', botName: 'Mila', branch: 'feat/retry-queue', pendingTool: 'Write',
  task: fr ? 'File de nouvelles tentatives' : 'Retry queue', text: 'apps/relay/src/push/retry.ts' } as unknown as Item;
const LINK = { fresh: true, pc: 'PC' };
const noop = () => {};

function Screen({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div className="mk-phone">
      <div className="mk-screen">
        <div className="mk-status"><span>12:14</span><span>● ● ●</span></div>
        <div className="app flex flex-col">{children}</div>
      </div>
    </div>
  );
}

const Footer = ({ item, keys = false }: { item: Item; keys?: boolean }) => (
  <DecisionFooter item={item} outcome={{ kind: 'idle' }} fresh changed={false} stillPending threadHref="#" withThread={!keys} keys={keys} onReread={noop} onDecide={noop} />
);

/** The request's screen (screens/RequestDetail.tsx, a permission): who asks, the command, then DecisionFooter. */
function Request({ item }: { item: Item }): JSX.Element {
  return (
    <Screen>
      <BackHeader title={copy.detail.heading.permission} fallback={{ name: 'sessions' }} label={copy.detail.back} link={LINK} />
      <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        <div className="mt-4 flex items-start gap-3 rounded-card border border-line bg-surface p-3.5">
          <MobileBot tool="claude" seed={item.sessionId} state="waiting_permission" />
          <div className="min-w-0 flex-1">
            <strong className="block text-body">{item.task}</strong>
            <p className="mt-0.5 text-meta text-muted">{item.botName} · {copy.tools.claude}</p>
            <p className="mt-0.5 text-meta text-muted">{item.repo} · <code className="font-mono text-[.9em]">{item.branch}</code></p>
          </div>
        </div>
        <div className="mt-[22px] mb-3">
          <Badge kind="permission" />
          <h1 className="mt-2.5 text-display leading-[1.25] font-semibold tracking-[-1px]">{copy.detail.commandTitle}</h1>
        </div>
        <Command text={item.text} />
        <dl className="my-[18px] grid grid-cols-[74px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-small">
          <dt className="text-muted">{copy.detail.branch}</dt><dd className="m-0"><code className="font-mono text-[.9em]">{item.branch}</code></dd>
          <dt className="text-muted">{copy.detail.asked}</dt><dd className="m-0">{copy.detail.ago(fr ? '1 min' : '1 min')}</dd>
        </dl>
      </main>
      <Footer item={item} />
    </Screen>
  );
}

/** A wide screen's request (m1-a-toi.html §12): its head, the command, and the buttons on one row. */
function Wide(): JSX.Element {
  return (
    <div className="mk-tablet">
      <div className="app flex flex-col">
        <DetailHeader back={<span className="w-2.5" />} tool="claude" name="Rex" dot="perm" sub="ledge · fix/relay-push"
          more={<><Pill tone="perm">{copy.cards.pill.permission}</Pill><a href="#" className={kitButtonClass({ size: 'sm', className: 'ml-1' })}><Icon name="terminal" className="size-4" />{copy.cards.openThread}</a></>} />
        <main className="pb-[22px]">
          <div className="mt-[22px] mb-3"><Badge kind="permission" /></div>
          <Command text={REX.text} />
        </main>
        <Footer item={REX} keys />
      </div>
    </div>
  );
}

/** After the tap (screens/Result.tsx): « Autorisation prise en compte », and what the session now is. */
function Done(): JSX.Element {
  return (
    <Screen>
      <BackHeader title={copy.result.header} fallback={{ name: 'sessions' }} label={copy.detail.back} link={LINK} />
      <main className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        <div className="flex flex-col items-start gap-4 pt-7">
          <div className="grid size-14 place-items-center rounded-full border border-ok/20 bg-ok/10 text-ok"><Icon name="check" className="size-[26px]" /></div>
          <span className="flex items-center gap-2 text-meta font-medium tracking-[0.4px] text-muted"><MobileBot tool="claude" seed="rex" state="idle" /><span>Rex · {REX.task}</span></span>
          <h1 className="text-display leading-[1.25] font-semibold tracking-[-1px]">{copy.result.allowed}</h1>
          <p className="text-body text-muted">{copy.result.body}</p>
          <p className="auto-line text-body"><Gauge />{A.result('Rex')}</p>
          <p className="text-body text-muted">{copy.result.final}</p>
        </div>
      </main>
    </Screen>
  );
}

type Shot = { id: string; title: string; caption: string; node: JSX.Element; kind?: 'tui' };
const phones: Shot[] = [
  { id: 'tel-rex', title: fr ? '1 · Téléphone : une commande dont le dialogue propose le mode auto' : '1 · Phone: a command whose dialog offers auto mode',
    caption: fr ? 'Sous « Toujours dans ce projet », « Autoriser et passer en mode auto ». Sous les boutons, ce que chacun accorde, en entier : la ligne du mode auto dit que toute la session change et que Ledge ne verra plus ses demandes.' : 'Under “Always in this project”, “Allow and switch to auto mode”. Under the buttons, what each one grants, whole: the auto-mode line says the whole session changes and Ledge will no longer see its requests.',
    node: <Request item={REX} /> },
  { id: 'tel-mila', title: fr ? '2 · Téléphone : un fichier à créer, sans mode auto' : '2 · Phone: a file to create, no auto mode',
    caption: fr ? 'Le dialogue de Claude Code pour un fichier ne propose pas le mode auto : rien ne change, comme aujourd’hui.' : 'Claude Code’s dialog for a file does not offer auto mode: nothing changes, as today.',
    node: <Request item={MILA} /> },
  { id: 'tel-fait', title: fr ? '3 · Téléphone : après le choix' : '3 · Phone: after the choice',
    caption: fr ? 'L’écran « Demande traitée » d’aujourd’hui, avec une ligne : la session est maintenant en mode auto.' : 'Today’s “Request handled” screen, with one line: the session is now in auto mode.',
    node: <Done /> },
  { id: 'tel-large', title: fr ? '4 · Écran large (tablette, téléphone à plat)' : '4 · Wide screen (tablet, phone on its side)',
    caption: fr ? 'Les boutons sur une ligne : le mode auto suit « Toujours… ». Y et N ne changent pas ; aucune touche pour le mode auto.' : 'The buttons on one row: auto mode follows “Always…”. Y and N do not change; no key for auto mode.',
    node: <Wide /> }
];

/* ───────────── `ledge tui` ───────────── */

type Seg = [string, string?];
const W = 112;
const cellsOf = (t: string) => [...t].length;
const len = (segs: Seg[]) => segs.reduce((n, [t]) => n + cellsOf(t), 0);
const R = (rows: Seg[][]) => rows.map((r, i) => (<span key={i}>{r.map(([t, c = ''], k) => {
  const cls = c.split(' '); const bold = cls.includes('b'); const name = cls.filter(x => x !== 'b').join(' ') || undefined;
  return <span key={k} className={name}>{bold ? <b>{t}</b> : t}</span>;
})}{'\n'}</span>));
/** A TitledBox (tui/ui/TitledBox.tsx): its title in capitals on the top border, its lines between two bars. */
const box = (title: string, lines: Seg[][], border = 'line', titleColor = 'dim'): Seg[][] => {
  const head = ` ${title.toUpperCase()} `;
  return [
    [['╭─', border], [head, titleColor], ['─'.repeat(W - 3 - cellsOf(head)) + '╮', border]],
    ...lines.map(l => [['│ ', border], ...l, [' '.repeat(Math.max(0, W - 4 - len(l)))], [' │', border]] as Seg[]),
    [['╰' + '─'.repeat(W - 2) + '╯', border]]
  ];
};
/** A key's button (tui/ui/SessionCard.tsx Button): its label, then its key, on the button's colour. */
const btn = (label: string, k: string, primary = false): Seg[] => [[` ${label} `, primary ? 'btnp' : 'btn'], [`${k} `, primary ? 'btnp dim' : 'btn dim'], ['  ']];
const T = fr
  ? { approval: 'Votre accord', since: 'depuis 1 min', wants: 'Rex veut exécuter', allow: 'Autoriser', deny: 'Refuser', always: 'Toujours', note: 'Refuser en expliquant', write: 'écrire', reply: 'Répondre à Rex…', answer: 'répondre',
      keys: [['esc', 'retour'], ['r', 'écrire'], ['j k', 'défiler'], ['espace', 'déplier'], ['d', 'diffs'], ['t', 'terminal'], ['a', 'attacher (tmux)'], ['m', 'modèle'], ['i', 'interrompre']] as [string, string][] }
  : { approval: 'Needs you', since: 'for 1 min', wants: 'Rex wants to run', allow: 'Allow', deny: 'Deny', always: 'Always', note: 'Deny with a note', write: 'write', reply: 'Reply to Rex…', answer: 'answer',
      keys: [['esc', 'back'], ['r', 'write'], ['j k', 'scroll'], ['space', 'unfold'], ['d', 'diffs'], ['t', 'terminal'], ['a', 'attach (tmux)'], ['m', 'model'], ['i', 'interrupt']] as [string, string][] };
const CRUMB = 'ledge › ⎇ fix/relay-push › Rex · WSL';
const bar = (crumb: string): JSX.Element => <span className="tb"> {crumb}</span>;
const keyBar = (lead: [string, string][]): JSX.Element => <span className="tb"> {[...T.keys.slice(0, 1), ...lead, ...T.keys.slice(1)].map(([a, b], i) => <span key={i}><span className="key">{a}</span><span className="dim"> {b}  </span></span>)}</span>;
const you = (clock: string): Seg[] => [[fr ? 'Vous' : 'You', 'coral b'], [`  ${clock}`, 'faint']];
const say = (text: string): Seg[] => [['  ' + text]];
const tools = (n: number): Seg[] => [['  ▸ ', 'faint'], [`${n} actions`, 'dim']];
const field = box(T.write, [[['❯ ', 'coral'], [T.reply, 'faint']]]);

function TuiRex(): JSX.Element {
  const thread: Seg[][] = [
    you('08:52'), say(fr ? 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige.' : 'Notifications lost while the relay is down never go out again. Find out why and fix it.'),
    tools(3), say(fr ? 'Un envoi en échec était marqué comme remis. Je le garde en file, puis je lance les tests du relais.' : 'A failed send was marked as delivered. It now stays queued; next, the relay’s tests.'), [['']]
  ];
  const request = box(`${T.approval} · ${T.since}`, [
    [[`${T.wants} `], ['(Bash)', 'faint'], [' :']],
    [['  '], ['pnpm --filter @paradow/ledge-relay test -- push', 'b']],
    [['']],
    [...btn(T.allow, 'y', true), ...btn(T.deny, 'n'), ...btn(T.always, 'A'), ...btn(A.short, 'M'), ...btn(T.note, 'r')],
    [[A.tuiNote('Rex'), 'faint']]
  ], 'red', 'red');
  return <pre>{bar(CRUMB)}{'\n'}{R(box('Rex', thread))}{R(request)}{R(field)}{keyBar([['y n A M', T.answer]])}</pre>;
}

function TuiApres(): JSX.Element {
  const thread: Seg[][] = [
    you('08:52'), say(fr ? 'Les notifications perdues pendant une coupure du relais ne repartent jamais. Trouve pourquoi et corrige.' : 'Notifications lost while the relay is down never go out again. Find out why and fix it.'),
    tools(3), say(fr ? 'Un envoi en échec était marqué comme remis. Je le garde en file, puis je lance les tests du relais.' : 'A failed send was marked as delivered. It now stays queued; next, the relay’s tests.'),
    [['  '], ['◆', 'red'], [' Bash   ', 'dim'], ['pnpm --filter @paradow/ledge-relay test -- push'], ['   '], [`→ ${A.tuiDecided}`, 'faint']],
    tools(2), [['']]
  ];
  return <pre>{bar(CRUMB)}{'\n'}{R(box('Rex', thread))}{R(field)}<span className="green"> {A.toast('Rex')}</span>{'\n'}{keyBar([])}</pre>;
}

const tuis: Shot[] = [
  { id: 'tui-rex', kind: 'tui', title: fr ? '5 · ledge tui : la demande, avec M' : '5 · ledge tui: the request, with M',
    caption: fr ? '« Mode auto » et sa touche M suivent « Toujours » ; une ligne discrète sous les touches dit ce que fait M. La barre du bas passe à « y n A M répondre ». Sans mode auto dans le dialogue, ni bouton, ni ligne, ni M.' : '“Auto mode” and its key M follow “Always”; a quiet line under the keys says what M does. The bottom bar reads “y n A M answer”. Without auto mode in the dialog: no button, no line, no M.',
    node: <TuiRex /> },
  { id: 'tui-apres', kind: 'tui', title: fr ? '6 · ledge tui : après M' : '6 · ledge tui: after M',
    caption: fr ? 'Le toast « ✓ Rex : autorisé, session en mode auto » ; dans le fil, la décision se lit « → autorisé · mode auto ». Les actions suivantes passent sans demande.' : 'The toast “✓ Rex: allowed, session in auto mode”; in the thread, the decision reads “→ allowed · auto mode”. The next actions go through without a request.',
    node: <TuiApres /> }
];

/* ───────────── The page ───────────── */

function Page(): JSX.Element {
  const go = (k: string, v: string) => { const n = new URLSearchParams(location.search); n.set(k, v); location.search = n.toString(); };
  const all = [...phones, ...tuis].filter(x => !only || x.id === only);
  return (
    <>
      {!only && (
        <div className="mk-bar">
          <b>{fr ? 'Ledge · mode auto de Claude : téléphone et ledge tui' : 'Ledge · Claude’s auto mode: phone and ledge tui'}</b>
          <span className="mk-seg" role="radiogroup">{(['dark', 'light'] as const).map(t => <button key={t} type="button" role="radio" aria-checked={theme === t} onClick={() => go('theme', t)}>{t === 'dark' ? (fr ? 'Sombre' : 'Dark') : (fr ? 'Clair' : 'Light')}</button>)}</span>
          <span className="mk-seg" role="radiogroup">{(['fr', 'en'] as const).map(l => <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => go('lang', l)}>{l.toUpperCase()}</button>)}</span>
          <span className="mk-fill" />
          <span className="text-meta text-muted">{fr ? 'À valider par Guillaume · fiche ledge-claude-auto-mode.md' : 'For Guillaume’s approval · sheet ledge-claude-auto-mode.md'}</span>
        </div>
      )}
      <div className="mk-main">
        {all.map(x => (
          <figure key={x.id} id={x.id} className={`mk-fig ${x.kind === 'tui' ? 'tui' : ''}`}>
            <figcaption><b>{x.title}</b><br />{x.caption}</figcaption>
            {x.node}
          </figure>
        ))}
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
