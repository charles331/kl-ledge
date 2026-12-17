// Mockup: the harness's shell mode (« ! ») on the phone and in `ledge tui` (docs/mockups/ledge-shell-mode-phone-tui.md).
// The phone screens are the mobile app's real header, field, buttons, reply view and copy; the shell card, the field's
// shell mode and their words (`N` below) are what this mockup proposes. The TUI figures are its lines as it would draw them.
import { useState, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { parseReply } from '@ledge/ui/reply/parse';
import { copy, lang as phoneLang } from '../../../apps/mobile/src/copy';
import { QUICK_REPLIES } from '../../../apps/mobile/src/model/thread';
import { DetailHeader } from '../../../apps/mobile/src/ui/kit/Controls';
import { MessageField } from '../../../apps/mobile/src/ui/MessageField';
import { ReplyView } from '../../../apps/mobile/src/ui/ReplyView';
import { chipClass, iconButtonClass } from '../../../apps/mobile/src/ui/Button';
import { Icon } from '../../../apps/mobile/src/ui/icons';

type Lang = 'fr' | 'en';
type Theme = 'dark' | 'light';
const q = new URLSearchParams(location.search);
const lang: Lang = phoneLang === 'en' ? 'en' : 'fr';
const theme: Theme = q.get('theme') === 'light' ? 'light' : 'dark';
const only = q.get('only');

/* ───────────── The new words (FR / EN): the same as Desktop's (apps/desktop/src/i18n, `shell`) ───────────── */

const N = {
  fr: { tag: 'shell', running: 'En cours…', none: 'Aucune sortie', fold: 'Replier', above: (n: number) => `${n} ${n === 1 ? 'ligne' : 'lignes'} au-dessus`,
    code: (n: number) => `code ${n}`, run: 'Lancer la commande',
    note: (name: string) => `Commande shell : ${name} la lance telle quelle, sans le modèle ; le résultat rejoint son contexte`,
    dur: (ms: number) => ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0).replace('.', ',')} s` : `${Math.round(ms / 60_000)} min` },
  en: { tag: 'shell', running: 'Running…', none: 'No output', fold: 'Fold', above: (n: number) => `${n} ${n === 1 ? 'line' : 'lines'} above`,
    code: (n: number) => `exit ${n}`, run: 'Run the command',
    note: (name: string) => `Shell command: ${name} runs it as typed, without the model; the output joins its context`,
    dur: (ms: number) => ms < 60_000 ? `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s` : `${Math.round(ms / 60_000)} min` }
}[lang];

/* ───────────── Sample data ───────────── */

const fr = lang === 'fr';
const TESTS = [
  '> desktop@0.73.4 test /w/ledge/apps/desktop', '> vitest run reply', '',
  ' ✓ test/reply.test.tsx > the field sends what is typed', ' ✓ test/reply.test.tsx > a refused send gives its text back',
  ' ✓ test/reply.test.tsx > « /btw » turns the field into an aside', ' ✓ test/reply.test.tsx > « ! » turns the field into a shell command',
  ' ✓ test/reply.test.tsx > the shell mode waits for a request to close', ' ✓ test/reply.test.tsx > Codex takes « ! » too',
  ' ✓ test/reply-images.test.tsx > the chips go with the text', ' ✓ test/reply-images.test.tsx > a dialog keeps the images back',
  ' ✓ test/reply-slash.test.tsx > the list opens on « / »', ' ✓ test/reply-slash.test.tsx > a blocked command does not go', '',
  ' Test Files  3 passed (3)', '      Tests  11 passed (11)', '   Start at  10:41:52', '   Duration  14.21s'
].join('\n');
const STATUS = ' M apps/desktop/src/session/Reply.tsx\n M apps/desktop/src/i18n/fr.ts\n?? apps/desktop/test/reply-shell.test.tsx';
// Claude puts stderr in stdout and gives no exit code: its card never says it failed (Guillaume's 1a).
const TYPECHECK = '> desktop@0.73.4 typecheck /w/ledge/apps/desktop\n> tsc --noEmit\n\ntest/reply-shell.test.tsx(14,22): error TS2345: Argument of type \'"!ls"\' is not assignable to parameter of type \'Draft\'.\n ELIFECYCLE  Command failed with exit code 2.';
// Codex gives one output (stdout and stderr together), its exit code and its duration.
const NOTIFY = ' FAIL  test/notify.test.ts > an expired subscription is dropped\nAssertionError: expected 410 to be 404\n ❯ test/notify.test.ts:42:24\n\n Test Files  1 failed (1)\n      Tests  1 failed | 2 passed (3)';
const DIFF = ' test/notify.test.ts | 3 ++-\n 1 file changed, 2 insertions(+), 1 deletion(-)';

const T = {
  rexAsk: fr ? 'Le typecheck du desktop casse depuis le dernier merge. Regarde.' : 'The desktop typecheck breaks since the last merge. Have a look.',
  rexDone: fr ? 'Le typecheck repasse : `btw` lisait `canAct` avant sa déclaration. Je n’ai rien commité.' : 'The typecheck passes again: `btw` read `canAct` before it was declared. I committed nothing.',
  rexAfter: fr ? 'Le typecheck échoue dans `reply-shell.test.tsx` : le test passe une chaîne là où `type` attend un `Draft`. Je corrige ?' : 'The typecheck fails in `reply-shell.test.tsx`: the test passes a string where `type` expects a `Draft`. Shall I fix it?',
  echoAsk: fr ? 'Écris les tests des notifications du relais.' : 'Write the tests for the relay’s notifications.',
  echoDone: fr ? 'Les tests sont écrits dans `test/notify.test.ts` : un envoi, un relais coupé, un abonnement expiré.' : 'The tests are in `test/notify.test.ts`: a send, a relay cut off, an expired subscription.',
  echoFix: fr ? 'Corrige le test de l’abonnement expiré.' : 'Fix the expired subscription test.'
};

/* ───────────── The phone ───────────── */

type Shell = { command: string; output?: string; status: 'sending' | 'running' | 'success' | 'failed'; exitCode?: number; durationMs?: number };

/** The shell card: the command, the last 8 lines of what it printed (« N lignes au-dessus » unfolds the rest), how it ended. */
function ShellCard({ s, open: opened = false }: { s: Shell; open?: boolean }): JSX.Element {
  const [open, setOpen] = useState(opened);
  const lines = s.output ? s.output.replace(/\n+$/, '').split('\n') : [];
  const hidden = open ? 0 : Math.max(0, lines.length - 8);
  return (
    <div className={`sh-row ${s.status}`}>
      <div className="sh-card">
        <div className="sh-cmd"><b className="sh-tag">{N.tag}</b><code><span className="sh-dollar" aria-hidden>$ </span>{s.command}</code></div>
        {lines.length > 8 && (
          <button type="button" className="sh-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="chevron" />{open ? N.fold : N.above(hidden)}
          </button>
        )}
        {s.status === 'sending' ? null
          : lines.length > 0 ? <pre className="sh-out">{lines.slice(hidden).join('\n')}</pre>
          : s.status === 'running' ? <div className="sh-wait"><i className="sh-spin" aria-hidden />{N.running}</div>
          : <div className="sh-wait">{N.none}</div>}
      </div>
      {s.status === 'sending'
        ? <div role="status" className="text-meta text-muted">{copy.thread.delivery.sending}</div>
        : (s.status === 'failed' || s.durationMs !== undefined) && (
          <div className="sh-meta">
            {s.status === 'failed' && s.exitCode !== undefined && <b className="sh-code">{N.code(s.exitCode)}</b>}
            {s.status === 'failed' && s.exitCode !== undefined && s.durationMs !== undefined && ' · '}
            {s.durationMs !== undefined && N.dur(s.durationMs)}
          </div>
        )}
    </div>
  );
}

const Me = ({ text }: { text: string }) => (
  <div className="flex flex-col items-end gap-1">
    <div className="max-w-[94%] rounded-2xl rounded-br-[4px] bg-raised p-3.5 text-body [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</div>
  </div>
);
const Agent = ({ text }: { text: string }) => (
  <div className="flex flex-col items-start gap-1">
    <article aria-label={copy.thread.agentLabel} className="max-w-[94%] rounded-2xl rounded-bl-[4px] border border-line bg-surface p-3.5 text-body [overflow-wrap:anywhere]">
      <ReplyView doc={parseReply(text)} />
    </article>
  </div>
);
/** The app's folded block of tools (screens/Thread.tsx, Tools), closed. */
const Tools = ({ names, n, running = false }: { names: string[]; n: number; running?: boolean }) => (
  <div className="rounded-lg border border-line font-mono text-small leading-4 text-muted">
    <div className="flex h-[34px] w-full items-center gap-1.5 px-2.5 text-left font-sans text-[12.5px]">
      <Icon name="chevron" className="size-3.5" />
      <span className="min-w-0 truncate">{copy.sessions.toolsNamed(n, names.join(', '))}</span>
      {running && <span className="ml-auto text-info">●</span>}
    </div>
  </div>
);
const Time = ({ label }: { label: string }) => <div className="text-center font-mono text-meta text-muted">{label}</div>;

type Foot = 'idle' | 'shell' | 'sending' | 'taken' | 'working';
const noImages = { items: [], add() {}, remove() {}, ready: true, ids: () => [], error: null } as never;

/** The thread's foot, as screens/Reply.tsx draws it; `shell`: the draft starts with « ! » on a Claude Code or Codex session. */
function PhoneFoot({ name, foot, draft = '' }: { name: string; foot: Foot; draft?: string }): JSX.Element {
  const C = copy.thread.composer;
  const status = foot === 'working' ? { tone: 'text-info', label: C.status.working } : foot === 'sending' ? { tone: 'text-info', label: C.status.sending }
    : foot === 'taken' ? { tone: 'text-ok', label: C.status.taken } : { tone: 'text-ok', label: C.status.idle };
  const enabled = foot === 'idle' || foot === 'shell';
  const shell = foot === 'shell';
  return (
    <footer className="flex-none border-t border-line bg-bg px-[18px] pt-2 pb-3">
      <div className={`flex items-center gap-1.5 pb-2 text-meta ${status.tone}`}><i className="inline-block size-1.5 flex-none rounded-full bg-current" />{status.label}</div>
      {/* The quick instructions would replace a command: hidden while the field holds « !… », as the « / » list hides them. */}
      {enabled && !shell && (
        <div role="group" aria-label={C.quickLabel} className="flex gap-1.5 overflow-x-auto pb-2 [scrollbar-width:none]">
          {QUICK_REPLIES.map(x => <button key={x} type="button" className={`${chipClass()} whitespace-nowrap`}>{x}</button>)}
        </div>
      )}
      <div className={shell ? 'sh-field' : undefined}>
        <MessageField id="draft" label={C.label(name)} sendLabel={shell ? N.run : C.send(name)} value={draft} onChange={() => {}} onSend={() => {}} canSend={enabled && draft !== ''}
          oneLine images={noImages} attachDisabled={shell ? true : undefined} placeholder={foot === 'working' ? C.placeholder.working : C.placeholder.idle(name)} disabled={!enabled} />
      </div>
      {shell && <p className="sh-note"><b className="sh-tag">{N.tag}</b><span>{N.note(name)}</span></p>}
    </footer>
  );
}

function Phone({ tool, name, sub, dot, children, foot, draft }: { tool: 'claude' | 'codex'; name: string; sub: string; dot: 'idle' | 'work'; children: ReactNode; foot: Foot; draft?: string }): JSX.Element {
  return (
    <div className="mk-phone">
      <div className="mk-screen">
        <div className="mk-status"><span>12:14</span><span>● ● ●</span></div>
        <div className="app flex flex-col">
          <DetailHeader back={<span className={iconButtonClass({ className: '-ml-2' })}><Icon name="back" /></span>} tool={tool} name={name} dot={dot} sub={sub}
            more={<span className={iconButtonClass({ className: 'text-muted' })}><Icon name="more" /></span>} />
          <main className="flex min-h-0 flex-1 flex-col justify-end gap-3.5 overflow-hidden pt-5 pb-4">{children}</main>
          <PhoneFoot name={name} foot={foot} {...(draft !== undefined ? { draft } : {})} />
        </div>
      </div>
    </div>
  );
}

const rexThread = (end: ReactNode) => (<>
  <Time label="11:51" />
  <Me text={T.rexAsk} />
  <Tools n={4} names={['Bash', 'Read', 'Edit']} />
  <Agent text={T.rexDone} />
  {end}
</>);

type PhoneShot = { id: string; title: string; caption: string; node: JSX.Element };
const phones: PhoneShot[] = [
  { id: 'tel-claude', title: fr ? '1 · Rex (Claude Code) : deux commandes' : '1 · Rex (Claude Code): two commands',
    caption: fr ? 'Une carte Claude n’a ni code ni bordure rouge : Claude ne donne pas de code de retour et mêle stderr à la sortie. Claude répond ensuite à la commande.' : 'A Claude card has no exit code and no red border: Claude gives no exit code and mixes stderr into the output. Claude then answers the command.',
    node: <Phone tool="claude" name="Rex" sub="feat/shell-mode" dot="idle" foot="idle">{rexThread(<>
      <ShellCard s={{ command: 'git status --short', output: STATUS, status: 'success', durationMs: 40 }} />
      <ShellCard s={{ command: 'pnpm --filter desktop typecheck', output: TYPECHECK, status: 'success', durationMs: 6900 }} />
      <Agent text={T.rexAfter} />
    </>)}</Phone> },
  { id: 'tel-long', title: fr ? '2 · Une longue sortie, repliée' : '2 · A long output, folded',
    caption: fr ? 'Les 8 dernières lignes ; « 10 lignes au-dessus » déplie le reste.' : 'The last 8 lines; “10 lines above” unfolds the rest.',
    node: <Phone tool="claude" name="Rex" sub="feat/shell-mode" dot="idle" foot="idle">{rexThread(<ShellCard s={{ command: 'pnpm --filter desktop test reply', output: TESTS, status: 'success', durationMs: 14_200 }} />)}</Phone> },
  { id: 'tel-deplie', title: fr ? '3 · Dépliée' : '3 · Unfolded',
    caption: fr ? 'Toute la sortie ; « Replier » revient aux 8 dernières lignes.' : 'The whole output; “Fold” goes back to the last 8 lines.',
    node: <Phone tool="claude" name="Rex" sub="feat/shell-mode" dot="idle" foot="idle"><ShellCard open s={{ command: 'pnpm --filter desktop test reply', output: TESTS, status: 'success', durationMs: 14_200 }} /></Phone> },
  { id: 'tel-codex', title: fr ? '4 · Echo (Codex) : un échec, puis un « ! » pendant son travail' : '4 · Echo (Codex): a failure, then a « ! » while it works',
    caption: fr ? 'Codex donne le code : « code 1 » en rouge et la bordure rouge. La commande tapée dans le terminal pendant le travail d’Echo se place à son moment, entre ses actions (3a).' : 'Codex gives the exit code: “exit 1” in red and the red border. The command typed in the terminal while Echo works sits at its moment, between its actions (3a).',
    node: <Phone tool="codex" name="Echo" sub="test/notifications" dot="work" foot="working">
      <Me text={T.echoAsk} />
      <Tools n={3} names={['shell', 'apply_patch']} />
      <Agent text={T.echoDone} />
      <ShellCard s={{ command: 'pnpm test notify', output: NOTIFY, status: 'failed', exitCode: 1, durationMs: 2400 }} />
      <Me text={T.echoFix} />
      <Tools n={2} names={['shell', 'apply_patch']} />
      <ShellCard s={{ command: 'git diff --stat', output: DIFF, status: 'success', durationMs: 90 }} />
      <Tools n={1} names={['shell']} running />
    </Phone> },
  { id: 'tel-saisie', title: fr ? '5 · Le champ en mode shell' : '5 · The field in shell mode',
    caption: fr ? 'Dès que le texte commence par « ! », sur Claude Code ou Codex libre : cadre bleu, texte mono, la note dessous, le bouton « Lancer la commande ». Les consignes rapides se retirent.' : 'As soon as the text starts with “!”, on a free Claude Code or Codex: blue frame, mono text, the note below, the button “Run the command”. The quick instructions step aside.',
    node: <Phone tool="claude" name="Rex" sub="feat/shell-mode" dot="idle" foot="shell" draft="!git log -5">{rexThread(null)}</Phone> },
  { id: 'tel-envoi', title: fr ? '6 · Envoyée depuis le téléphone' : '6 · Sent from the phone',
    caption: fr ? 'La carte de la commande, « Envoi au PC… » dessous, le temps que le PC la prenne.' : 'The command’s card, “Sending to the PC…” under it, until the PC takes it.',
    node: <Phone tool="claude" name="Rex" sub="feat/shell-mode" dot="idle" foot="sending">{rexThread(<ShellCard s={{ command: 'git log -5', status: 'sending' }} />)}</Phone> },
  { id: 'tel-encours', title: fr ? '7 · En cours' : '7 · Running',
    caption: fr ? 'Prise par le PC : « En cours… » jusqu’à la sortie. Seul un « ! » envoyé depuis Ledge a cet état.' : 'Taken by the PC: “Running…” until the output comes. Only a « ! » sent from Ledge has this state.',
    node: <Phone tool="claude" name="Rex" sub="feat/shell-mode" dot="work" foot="taken">{rexThread(<ShellCard s={{ command: 'git log -5', status: 'running' }} />)}</Phone> }
];

/* ───────────── `ledge tui` ───────────── */

type Seg = [string, string?];
const W = 80;
const len = (segs: Seg[]) => segs.reduce((n, [t]) => n + [...t].length, 0);
/** One row: what is on the left, what is on the right at the row's end (the TUI's `row`). */
const line = (left: Seg[], right: Seg[] = []): Seg[] => right.length ? [...left, [' '.repeat(Math.max(1, W - 1 - len(left) - len(right)))], ...right] : left;
const out = (text: string): Seg[][] => text.split('\n').map(l => [['  │ ', 'faint'], [l, 'dim']]);
const R = (rows: Seg[][], sel?: number) => rows.map((r, i) => (<span key={i}>
  <span className={i === sel ? 'sel' : undefined}>{r.map(([t, c = ''], k) => { const cls = c.split(' '); const bold = cls.includes('b'); const name = cls.filter(x => x !== 'b').join(' ') || undefined;
    return <span key={k} className={name}>{bold ? <b>{t}</b> : t}</span>; })}</span>{'\n'}</span>
));
/** A text's rows at the TUI's width, broken between words, under a 2-column indent. */
const prose = (text: string): Seg[][] => {
  const rows: string[] = [''];
  for (const w of text.replaceAll('`', '').split(' ')) { const last = rows.at(-1)!; if (last && last.length + 1 + w.length > W - 4) rows.push(w); else rows[rows.length - 1] = last ? `${last} ${w}` : w; }
  return rows.map(r => [['  ' + r]]);
};
const you = (clock: string, shell = true): Seg[] => [[fr ? 'Vous' : 'You', 'coral b'], [`  ${clock}`, 'faint'], ...(shell ? [['  shell', 'blue'] as Seg] : [])];
const cmd = (c: string, meta: Seg[]): Seg[] => line([['  $ ', 'blue'], [c]], meta);
const bar = (crumb: string): JSX.Element => <span className="tb"> {crumb}</span>;
const keys = (k: [string, string][]): JSX.Element => <span className="tb"> {k.map(([a, b], i) => <span key={i}><span className="key">{a}</span><span className="dim"> {b}  </span></span>)}</span>;
const READ_KEYS: [string, string][] = fr ? [['esc', 'retour'], ['r', 'écrire'], ['j k', 'défiler'], ['espace', 'déplier'], ['d', 'diffs'], ['t', 'terminal']] : [['esc', 'back'], ['r', 'write'], ['j k', 'scroll'], ['space', 'unfold'], ['d', 'diffs'], ['t', 'terminal']];

function TuiRex(): JSX.Element {
  const rows: Seg[][] = [
    you('11:51', false), ...prose(T.rexAsk), [['  ▸ ', 'faint'], [fr ? '4 actions' : '4 actions', 'dim']], ...prose(T.rexDone), [['']],
    you('11:56'), cmd('git status --short', [[N.dur(40), 'faint']]), ...out(STATUS), [['']],
    you('11:58'), cmd('pnpm --filter desktop typecheck', [[N.dur(6900), 'faint']]),
    ...out('> desktop@0.73.4 typecheck /w/ledge/apps/desktop\n> tsc --noEmit\n\ntest/reply-shell.test.tsx(14,22): error TS2345: Argument of type \'"!ls"\' is not'),
    [['  │ ', 'faint'], ['↪ ', 'faint'], ['assignable to parameter of type \'Draft\'.', 'dim']], ...out(' ELIFECYCLE  Command failed with exit code 2.'),
    ...prose(T.rexAfter), [['']],
    you('12:11'), cmd('pnpm --filter desktop test reply', [[N.dur(14_200), 'faint']]),
    [['  │ ', 'faint'], [`… ${N.above(10)} · ${fr ? 'espace déplier' : 'space unfolds'}`, 'faint']], ...out(TESTS.split('\n').slice(-8).join('\n'))
  ];
  const sel = rows.length - 10;
  return (
    <pre>
      {bar(`ledge › ⎇ feat/shell-mode › Rex · WSL`)}{'\n'}{'\n'}
      {R(rows, sel)}{'\n'}
      {keys(READ_KEYS)}
    </pre>
  );
}

function TuiEcho(): JSX.Element {
  const rows: Seg[][] = [
    you('11:40'), cmd('pnpm test notify', [[N.code(1), 'red'], ['  '], [N.dur(2400), 'faint']]), ...out(NOTIFY), [['']],
    you('11:44', false), ...prose(T.echoFix),
    line([['  ✓ ', 'green'], ['shell  ', 'dim'], ['rg -n expired test/notify.test.ts']], [[N.dur(300), 'faint']]),
    line([['  ✓ ', 'green'], ['apply_patch  ', 'dim'], ['test/notify.test.ts']], [['+2', 'green'], [' '], ['−1', 'red'], ['  '], [N.dur(300), 'faint']]),
    you('11:45'), cmd('git diff --stat', [[N.dur(90), 'faint']]), ...out(DIFF),
    line([['  ⠹ ', 'blue'], ['shell  ', 'dim'], ['pnpm test notify']], [['   4 s', 'blue']])
  ];
  return (
    <pre>
      {bar(`synapse › ⎇ test/notifications › Echo · WSL`)}{'\n'}{'\n'}
      {R(rows)}{'\n'}
      {keys(fr ? [['esc', 'retour'], ['r', 'écrire'], ['j k', 'défiler'], ['espace', 'déplier'], ['i', 'interrompre']] : [['esc', 'back'], ['r', 'write'], ['j k', 'scroll'], ['space', 'unfold'], ['i', 'interrupt']])}
    </pre>
  );
}

/** The field (« r »), its box titled after what it holds; in shell mode: blue, « shell » and the note, « ↵ lancer la commande ». */
function TuiField({ sent }: { sent: boolean }): JSX.Element {
  const rows: Seg[][] = [
    you('11:51', false), ...prose(T.rexAsk), [['  ▸ ', 'faint'], ['4 actions', 'dim']], ...prose(T.rexDone), [['']],
    ...(sent ? [you('12:14'), cmd('git log -5', [['⠹ ', 'blue'], ['1 s', 'blue']]), [['  │ ', 'faint'], ['⠹ ', 'blue'], [N.running, 'faint']] as Seg[]] : [])
  ];
  const title = ` ${N.tag} `;
  const foot = ` ${fr ? 'Rex la lance telle quelle, sans le modèle' : 'Rex runs it as typed, without the model'} `;
  const inner = W - 2;
  return (
    <pre>
      {bar(`ledge › ⎇ feat/shell-mode › Rex · WSL`)}{'\n'}{'\n'}
      {R(rows)}
      {sent ? <>{'\n'}{keys(READ_KEYS)}</> : <>
        <span className="blue">{'╭─'}</span><span className="blue"><b>{title}</b></span><span className="blue">{'─'.repeat(inner - 1 - title.length)}{'╮'}</span>{'\n'}
        <span className="blue">│</span> !git log -5<span className="sel" style={{ width: '0.6em' }}> </span>{' '.repeat(inner - 13)}<span className="blue">│</span>{'\n'}
        <span className="blue">{'╰'}{'─'.repeat(inner - 1 - [...foot].length)}</span><span className="faint">{foot}</span><span className="blue">{'─╯'}</span>{'\n'}
        {keys(fr ? [['↵', 'lancer la commande'], ['alt+↵', 'nouvelle ligne'], ['esc', 'garder et sortir'], ['↑ ↓', 'ligne · historique'], ['ctrl+u', 'effacer']]
          : [['↵', 'run the command'], ['alt+↵', 'new line'], ['esc', 'keep and leave'], ['↑ ↓', 'line · history'], ['ctrl+u', 'clear']])}
      </>}
    </pre>
  );
}

const tuis: { id: string; title: string; caption: string; node: JSX.Element }[] = [
  { id: 'tui-claude', title: fr ? '8 · ledge tui : Rex (Claude Code)' : '8 · ledge tui: Rex (Claude Code)',
    caption: fr ? '« Vous · heure · shell », puis « $ commande » et sa durée, la sortie sous un filet « │ ». Ni code ni rouge chez Claude. La longue sortie montre ses 8 dernières lignes ; espace la déplie quand elle est sélectionnée.' : '“You · time · shell”, then “$ command” and its duration, the output under a “│” rule. No exit code and no red for Claude. The long output shows its last 8 lines; space unfolds it when selected.',
    node: <TuiRex /> },
  { id: 'tui-codex', title: fr ? '9 · ledge tui : Echo (Codex)' : '9 · ledge tui: Echo (Codex)',
    caption: fr ? 'Codex : « code 1 » en rouge avant la durée. Le « ! » tapé pendant son travail est à son moment, entre ses actions (3a).' : 'Codex: “exit 1” in red before the duration. The « ! » typed while it works is at its moment, between its actions (3a).',
    node: <TuiEcho /> },
  { id: 'tui-saisie', title: fr ? '10 · ledge tui : le champ en mode shell' : '10 · ledge tui: the field in shell mode',
    caption: fr ? 'Le cadre passe en bleu, titré « shell », la note en pied ; la touche ↵ dit « lancer la commande ».' : 'The box turns blue, titled “shell”, the note at its foot; the ↵ key says “run the command”.',
    node: <TuiField sent={false} /> },
  { id: 'tui-encours', title: fr ? '11 · ledge tui : envoyée, en cours' : '11 · ledge tui: sent, running',
    caption: fr ? 'Un « ! » envoyé depuis Ledge : « En cours… » et son temps qui tourne, jusqu’à la sortie.' : 'A « ! » sent from Ledge: “Running…” and its time ticking, until the output comes.',
    node: <TuiField sent /> }
];

/* ───────────── The page ───────────── */

function Page(): JSX.Element {
  const go = (k: string, v: string) => { const n = new URLSearchParams(location.search); n.set(k, v); location.search = n.toString(); };
  const all = [...phones.map(p => ({ ...p, kind: 'phone' })), ...tuis.map(t => ({ ...t, kind: 'tui' }))].filter(x => !only || x.id === only);
  return (
    <>
      {!only && (
        <div className="mk-bar">
          <b>{fr ? 'Ledge · mode shell « ! » : téléphone et ledge tui' : 'Ledge · shell mode « ! »: phone and ledge tui'}</b>
          <span className="mk-seg" role="radiogroup">{(['dark', 'light'] as const).map(t => <button key={t} type="button" role="radio" aria-checked={theme === t} onClick={() => go('theme', t)}>{t === 'dark' ? (fr ? 'Sombre' : 'Dark') : (fr ? 'Clair' : 'Light')}</button>)}</span>
          <span className="mk-seg" role="radiogroup">{(['fr', 'en'] as const).map(l => <button key={l} type="button" role="radio" aria-checked={lang === l} onClick={() => go('lang', l)}>{l.toUpperCase()}</button>)}</span>
          <span className="mk-fill" />
          <span className="text-meta text-muted">{fr ? 'À valider par Guillaume · fiche ledge-shell-mode-phone-tui.md' : 'For Guillaume’s approval · sheet ledge-shell-mode-phone-tui.md'}</span>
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
